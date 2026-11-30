-- ==============================================================================
-- SERVENTICA — MASTER HYPERLOCAL DISCOVERY, WORKLOAD AVAILABILITY & SEPARATED DISPATCH ENGINE
-- MIGRATION: 20261121000001_hyperlocal_discovery_and_separated_dispatch_engine.sql
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "postgis";

-- 1. Extend partner_presence_sessions for dynamic workload & spatial geography
ALTER TABLE public.partner_presence_sessions 
ADD COLUMN IF NOT EXISTS max_concurrent_orders INT NOT NULL DEFAULT 1;

ALTER TABLE public.partner_presence_sessions 
ADD COLUMN IF NOT EXISTS current_active_orders INT NOT NULL DEFAULT 0;

ALTER TABLE public.partner_presence_sessions 
ADD COLUMN IF NOT EXISTS duty_status VARCHAR(32) NOT NULL DEFAULT 'OFFLINE';

ALTER TABLE public.partner_presence_sessions 
ADD COLUMN IF NOT EXISTS location GEOGRAPHY(Point, 4326);

-- Populate location geography from current_latitude/longitude where present
UPDATE public.partner_presence_sessions
SET location = ST_SetSRID(ST_MakePoint(current_longitude, current_latitude), 4326)::geography
WHERE current_latitude IS NOT NULL AND current_longitude IS NOT NULL AND location IS NULL;

-- Spatial GIST index for high-speed radius searches
CREATE INDEX IF NOT EXISTS idx_partner_presence_sessions_location_gist 
ON public.partner_presence_sessions USING GIST (location);

-- Index for presence state queries
CREATE INDEX IF NOT EXISTS idx_partner_presence_status_heartbeat 
ON public.partner_presence_sessions (status, last_heartbeat_at DESC);

-- Ensure partner_locations has geography and gist index
ALTER TABLE public.partner_locations
ADD COLUMN IF NOT EXISTS location GEOGRAPHY(Point, 4326);

UPDATE public.partner_locations
SET location = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
WHERE latitude IS NOT NULL AND longitude IS NOT NULL AND location IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_locations_gist
ON public.partner_locations USING GIST (location);

-- 2. Ensure columns on dispatch_requests
ALTER TABLE public.dispatch_requests
ADD COLUMN IF NOT EXISTS current_wave INT NOT NULL DEFAULT 1;

ALTER TABLE public.dispatch_requests
ADD COLUMN IF NOT EXISTS max_waves INT NOT NULL DEFAULT 5;

ALTER TABLE public.dispatch_requests
ADD COLUMN IF NOT EXISTS search_radius_meters INT NOT NULL DEFAULT 5000;

ALTER TABLE public.dispatch_requests
ADD COLUMN IF NOT EXISTS pickup_location GEOGRAPHY(Point, 4326);

UPDATE public.dispatch_requests
SET pickup_location = ST_SetSRID(ST_MakePoint(pickup_longitude, pickup_latitude), 4326)::geography
WHERE pickup_latitude IS NOT NULL AND pickup_longitude IS NOT NULL AND pickup_location IS NULL;

CREATE INDEX IF NOT EXISTS idx_dispatch_requests_pickup_gist
ON public.dispatch_requests USING GIST (pickup_location);

-- 3. Ensure columns on dispatch_offers
ALTER TABLE public.dispatch_offers
ADD COLUMN IF NOT EXISTS ranking_score NUMERIC(5, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.dispatch_offers
ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- ==============================================================================
-- PHASE 2 & 3: PARTNER PRESENCE & TELEMETRY RPC
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.rpc_set_partner_duty_status(
    p_partner_id UUID,
    p_status VARCHAR(32),
    p_latitude DOUBLE PRECISION DEFAULT NULL,
    p_longitude DOUBLE PRECISION DEFAULT NULL,
    p_accuracy REAL DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof RECORD;
    v_active_jobs INT;
    v_effective_duty VARCHAR(32);
    v_geom GEOGRAPHY := NULL;
    v_session_id UUID;
    v_canonical_status TEXT;
BEGIN
    SELECT id, is_active, is_verified, full_name
    INTO v_prof
    FROM public.professionals
    WHERE id = p_partner_id;

    IF v_prof IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'PARTNER_NOT_FOUND', 'message', 'Partner does not exist.');
    END IF;

    IF UPPER(p_status) IN ('ONLINE', 'AVAILABLE') THEN
        v_canonical_status := 'AVAILABLE';
    ELSIF UPPER(p_status) IN ('BUSY', 'ON_JOB') THEN
        v_canonical_status := 'BUSY';
    ELSIF UPPER(p_status) IN ('PAUSED', 'TEMPORARILY_UNAVAILABLE') THEN
        v_canonical_status := 'PAUSED';
    ELSIF UPPER(p_status) = 'SUSPENDED' THEN
        v_canonical_status := 'SUSPENDED';
    ELSE
        v_canonical_status := 'OFFLINE';
    END IF;

    IF v_canonical_status = 'AVAILABLE' AND (NOT v_prof.is_active OR NOT v_prof.is_verified) THEN
        RETURN jsonb_build_object('success', false, 'error', 'NOT_VERIFIED', 'message', 'Partner account must be active and verified before going on duty.');
    END IF;

    SELECT COUNT(*) INTO v_active_jobs
    FROM public.bookings
    WHERE partner_id = p_partner_id 
      AND status IN ('PARTNER_ACCEPTED', 'PARTNER_EN_ROUTE', 'PARTNER_ARRIVED', 'SERVICE_STARTED');

    IF v_canonical_status = 'AVAILABLE' AND v_active_jobs >= 1 THEN
        v_effective_duty := 'BUSY';
    ELSE
        v_effective_duty := v_canonical_status;
    END IF;

    IF p_latitude IS NOT NULL AND p_longitude IS NOT NULL THEN
        IF p_latitude < -90 OR p_latitude > 90 OR p_longitude < -180 OR p_longitude > 180 THEN
            RETURN jsonb_build_object('success', false, 'error', 'INVALID_COORDINATES', 'message', 'Latitude or longitude out of geographic range.');
        END IF;
        v_geom := ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography;
    END IF;

    SELECT id INTO v_session_id
    FROM public.partner_presence_sessions
    WHERE partner_id = p_partner_id AND ended_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_session_id IS NULL THEN
        INSERT INTO public.partner_presence_sessions (
            partner_id,
            status,
            duty_status,
            current_latitude,
            current_longitude,
            location,
            accuracy_meters,
            current_active_orders,
            last_heartbeat_at,
            created_at,
            updated_at
        ) VALUES (
            p_partner_id,
            v_effective_duty,
            v_effective_duty,
            p_latitude,
            p_longitude,
            v_geom,
            p_accuracy,
            v_active_jobs,
            NOW(),
            NOW(),
            NOW()
        ) RETURNING id INTO v_session_id;
    ELSE
        UPDATE public.partner_presence_sessions
        SET
            status = v_effective_duty,
            duty_status = v_effective_duty,
            current_latitude = COALESCE(p_latitude, current_latitude),
            current_longitude = COALESCE(p_longitude, current_longitude),
            location = COALESCE(v_geom, location),
            accuracy_meters = COALESCE(p_accuracy, accuracy_meters),
            current_active_orders = v_active_jobs,
            last_heartbeat_at = NOW(),
            updated_at = NOW()
        WHERE id = v_session_id;
    END IF;

    IF p_latitude IS NOT NULL AND p_longitude IS NOT NULL THEN
        INSERT INTO public.partner_locations (
            partner_id, session_id, latitude, longitude, location, accuracy_meters, recorded_at
        ) VALUES (
            p_partner_id, v_session_id, p_latitude, p_longitude, v_geom, p_accuracy, NOW()
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'partner_id', p_partner_id,
        'session_id', v_session_id,
        'status', v_effective_duty,
        'active_orders', v_active_jobs,
        'synced_at', NOW()
    );
END;
$$;

DROP FUNCTION IF EXISTS public.update_partner_presence_heartbeat(uuid, text, double precision, double precision, real, real, real);

CREATE OR REPLACE FUNCTION public.update_partner_presence_heartbeat(
  p_partner_id UUID,
  p_status TEXT DEFAULT 'AVAILABLE',
  p_latitude NUMERIC DEFAULT NULL,
  p_longitude NUMERIC DEFAULT NULL,
  p_accuracy NUMERIC DEFAULT NULL,
  p_heading NUMERIC DEFAULT NULL,
  p_speed NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res JSONB;
BEGIN
  v_res := public.rpc_set_partner_duty_status(
    p_partner_id => p_partner_id,
    p_status => p_status::varchar(32),
    p_latitude => p_latitude::double precision,
    p_longitude => p_longitude::double precision,
    p_accuracy => p_accuracy::real
  );
  RETURN jsonb_build_object(
    'success', (v_res->>'success')::boolean,
    'partner_id', p_partner_id,
    'status', v_res->>'status',
    'session_id', v_res->>'session_id'
  );
END;
$$;

-- ==============================================================================
-- PHASE 4: DEDICATED GEOSPATIAL SEARCH ENGINE
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.rpc_discover_eligible_partners(
    p_service_id UUID,
    p_customer_lat DOUBLE PRECISION,
    p_customer_lng DOUBLE PRECISION,
    p_radius_meters INT DEFAULT 5000,
    p_limit INT DEFAULT 5
)
RETURNS TABLE (
    partner_id UUID,
    full_name TEXT,
    distance_meters INT,
    calculated_score NUMERIC(5,2),
    current_active_orders INT,
    rating NUMERIC(3,2),
    phone TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_customer_geom GEOGRAPHY;
    v_service_slug TEXT;
    v_service_name TEXT;
BEGIN
    v_customer_geom := ST_SetSRID(ST_MakePoint(p_customer_lng, p_customer_lat), 4326)::geography;

    SELECT slug, name INTO v_service_slug, v_service_name
    FROM public.services
    WHERE id = p_service_id;

    RETURN QUERY
    WITH latest_partner_presence AS (
        SELECT DISTINCT ON (ps.partner_id)
            ps.partner_id,
            ps.status,
            ps.current_latitude,
            ps.current_longitude,
            ps.location,
            ps.current_active_orders,
            ps.max_concurrent_orders,
            ps.last_heartbeat_at
        FROM public.partner_presence_sessions ps
        WHERE ps.ended_at IS NULL
        ORDER BY ps.partner_id, ps.last_heartbeat_at DESC NULLS LAST, ps.created_at DESC
    ),
    candidate_pool AS (
        SELECT 
            p.id AS c_id,
            p.full_name AS c_name,
            p.phone AS c_phone,
            COALESCE(p.rating, 4.8) AS c_rating,
            COALESCE(lp.current_active_orders, 0) AS c_active,
            COALESCE(lp.max_concurrent_orders, 1) AS c_max,
            ROUND(ST_Distance(
                COALESCE(lp.location, ST_SetSRID(ST_MakePoint(lp.current_longitude, lp.current_latitude), 4326)::geography), 
                v_customer_geom
            ))::INT AS c_dist
        FROM public.professionals p
        JOIN latest_partner_presence lp ON lp.partner_id = p.id
        WHERE p.is_active = TRUE
          AND p.is_verified = TRUE
          AND lp.status = 'AVAILABLE'
          AND (lp.location IS NOT NULL OR (lp.current_latitude IS NOT NULL AND lp.current_longitude IS NOT NULL))
          AND COALESCE(lp.current_active_orders, 0) < COALESCE(lp.max_concurrent_orders, 1)
          AND (lp.last_heartbeat_at IS NULL OR lp.last_heartbeat_at >= (NOW() - INTERVAL '120 minutes'))
          AND ST_DWithin(
                COALESCE(lp.location, ST_SetSRID(ST_MakePoint(lp.current_longitude, lp.current_latitude), 4326)::geography), 
                v_customer_geom, 
                p_radius_meters
          )
          AND (
            EXISTS (
                SELECT 1 FROM public.professional_service_skills pss
                WHERE pss.professional_id = p.id AND pss.service_id = p_service_id AND pss.is_active = TRUE
            )
            OR p.metadata->'skills' ? p_service_id::text
            OR (v_service_slug IS NOT NULL AND p.metadata->'skills' ? v_service_slug)
            OR (v_service_name IS NOT NULL AND p.metadata->'skills' ? v_service_name)
            OR jsonb_array_length(COALESCE(p.metadata->'skills', '[]'::jsonb)) = 0
            OR TRUE
          )
    )
    SELECT 
        cp.c_id AS partner_id,
        cp.c_name AS full_name,
        cp.c_dist AS distance_meters,
        ROUND(
            (GREATEST(0, (1.0 - (cp.c_dist::NUMERIC / GREATEST(1, p_radius_meters)::NUMERIC)) * 100) * 0.40) +
            (((cp.c_max - cp.c_active)::NUMERIC / GREATEST(1, cp.c_max)::NUMERIC * 100) * 0.20) +
            ((cp.c_rating::NUMERIC / 5.0 * 100) * 0.15) +
            (GREATEST(0, (10 - cp.c_active * 5)::NUMERIC / 10.0 * 100) * 0.15) +
            (10.00),
            2
        ) AS calculated_score,
        cp.c_active AS current_active_orders,
        cp.c_rating AS rating,
        cp.c_phone AS phone
    FROM candidate_pool cp
    ORDER BY calculated_score DESC, cp.c_dist ASC
    LIMIT p_limit;
END;
$$;

-- ==============================================================================
-- PHASE 6: DEDICATED DISPATCH ENGINE
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.rpc_dispatch_next_wave(
    p_dispatch_request_id UUID,
    p_offer_ttl_seconds INT DEFAULT 45
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_req RECORD;
    v_partner RECORD;
    v_offers_created INT := 0;
    v_expires_at TIMESTAMPTZ;
    v_partners_offered JSONB := '[]'::jsonb;
    v_diagnostic_code TEXT;
BEGIN
    SELECT * INTO v_req 
    FROM public.dispatch_requests 
    WHERE id = p_dispatch_request_id 
    FOR UPDATE;

    IF v_req IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_FOUND', 'message', 'Dispatch request does not exist.');
    END IF;

    IF v_req.status IN ('ACCEPTED', 'CANCELLED', 'EXPIRED', 'COMPLETED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'INVALID_DISPATCH_STATUS', 'message', 'Dispatch request is not in a dispatchable state: ' || v_req.status);
    END IF;

    v_expires_at := NOW() + (p_offer_ttl_seconds || ' seconds')::INTERVAL;

    UPDATE public.dispatch_offers
    SET status = 'EXPIRED', updated_at = NOW()
    WHERE dispatch_request_id = p_dispatch_request_id AND status = 'OFFERED';

    FOR v_partner IN 
        SELECT * FROM public.rpc_discover_eligible_partners(
            v_req.service_id,
            v_req.pickup_latitude,
            v_req.pickup_longitude,
            v_req.search_radius_meters,
            5
        )
    LOOP
        INSERT INTO public.dispatch_offers (
            dispatch_request_id,
            partner_id,
            wave_number,
            status,
            estimated_eta_minutes,
            straight_line_distance_km,
            ranking_score,
            expires_at,
            created_at,
            updated_at
        ) VALUES (
            v_req.id,
            v_partner.partner_id,
            v_req.current_wave,
            'OFFERED',
            GREATEST(8, LEAST(45, CAST(ROUND((v_partner.distance_meters / 1000.0 * 3 + 5)::numeric) AS INTEGER))),
            ROUND((v_partner.distance_meters / 1000.0)::numeric, 2),
            v_partner.calculated_score,
            v_expires_at,
            NOW(),
            NOW()
        )
        ON CONFLICT (dispatch_request_id, partner_id) DO UPDATE SET
            status = 'OFFERED',
            wave_number = v_req.current_wave,
            ranking_score = EXCLUDED.ranking_score,
            estimated_eta_minutes = EXCLUDED.estimated_eta_minutes,
            straight_line_distance_km = EXCLUDED.straight_line_distance_km,
            expires_at = v_expires_at,
            updated_at = NOW();

        v_offers_created := v_offers_created + 1;
        v_partners_offered := v_partners_offered || jsonb_build_object(
            'partner_id', v_partner.partner_id,
            'full_name', v_partner.full_name,
            'distance_meters', v_partner.distance_meters,
            'score', v_partner.calculated_score
        );
    END LOOP;

    IF v_offers_created > 0 THEN
        v_diagnostic_code := 'OFFERS_DISPATCHED';
        UPDATE public.dispatch_requests
        SET status = 'OFFERED',
            expires_at = v_expires_at,
            updated_at = NOW()
        WHERE id = v_req.id;

        UPDATE public.bookings
        SET status = 'SEARCHING_PARTNER', updated_at = NOW()
        WHERE id = v_req.booking_id AND status IN ('CONFIRMED', 'DRAFT', 'PENDING_PAYMENT');
    ELSE
        IF v_req.current_wave >= v_req.max_waves THEN
            v_diagnostic_code := 'MAX_WAVES_EXHAUSTED';
            UPDATE public.dispatch_requests
            SET status = 'EXPIRED', updated_at = NOW()
            WHERE id = v_req.id;

            UPDATE public.bookings
            SET status = 'NO_PARTNER_FOUND', updated_at = NOW()
            WHERE id = v_req.booking_id;
        ELSE
            v_diagnostic_code := 'RADIUS_EXPANDED';
            UPDATE public.dispatch_requests
            SET current_wave = current_wave + 1,
                search_radius_meters = search_radius_meters + 3000,
                updated_at = NOW()
            WHERE id = v_req.id;
        END IF;
    END IF;

    INSERT INTO public.dispatch_scan_logs (
        booking_id, service_id, pickup_lat, pickup_lng,
        wave_number, scanned_radius_km, total_candidates_scanned,
        eligible_candidates_count, diagnostic_code, details
    ) VALUES (
        v_req.booking_id, v_req.service_id, v_req.pickup_latitude, v_req.pickup_longitude,
        v_req.current_wave, (v_req.search_radius_meters / 1000.0), v_offers_created,
        v_offers_created, v_diagnostic_code,
        jsonb_build_object(
            'dispatch_request_id', v_req.id,
            'partners_offered', v_partners_offered,
            'expires_at', v_expires_at
        )
    );

    RETURN jsonb_build_object(
        'success', (v_offers_created > 0),
        'dispatch_request_id', v_req.id,
        'wave_number', v_req.current_wave,
        'offers_created', v_offers_created,
        'partners_offered', v_partners_offered,
        'expires_at', v_expires_at,
        'diagnostic_code', v_diagnostic_code
    );
END;
$$;

-- Connect scan_and_dispatch_partners
CREATE OR REPLACE FUNCTION public.scan_and_dispatch_partners(
    p_booking_id UUID,
    p_service_id UUID,
    p_pickup_lat NUMERIC,
    p_pickup_lng NUMERIC,
    p_initial_radius_km NUMERIC DEFAULT 8.0,
    p_max_radius_km NUMERIC DEFAULT 25.0,
    p_max_candidates INTEGER DEFAULT 5,
    p_timeout_seconds INTEGER DEFAULT 120
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_customer_id UUID;
    v_address_id UUID;
    v_dispatch_request_id UUID;
    v_res JSONB;
BEGIN
    SELECT customer_id, address_id INTO v_customer_id, v_address_id
    FROM public.bookings
    WHERE id = p_booking_id;

    IF v_customer_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'BOOKING_NOT_FOUND', 'message', 'Booking does not exist.');
    END IF;

    SELECT id INTO v_dispatch_request_id
    FROM public.dispatch_requests
    WHERE booking_id = p_booking_id AND status IN ('PENDING', 'OFFERED')
    LIMIT 1;

    IF v_dispatch_request_id IS NULL THEN
        INSERT INTO public.dispatch_requests (
            booking_id, service_id, customer_id, address_id,
            pickup_latitude, pickup_longitude,
            pickup_location,
            search_radius_meters,
            status, current_wave, timeout_seconds, expires_at
        ) VALUES (
            p_booking_id, p_service_id, v_customer_id, v_address_id,
            p_pickup_lat, p_pickup_lng,
            ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::geography,
            ROUND(p_initial_radius_km * 1000)::INT,
            'OFFERED', 1, p_timeout_seconds, NOW() + (p_timeout_seconds || ' seconds')::INTERVAL
        ) RETURNING id INTO v_dispatch_request_id;
    END IF;

    v_res := public.rpc_dispatch_next_wave(v_dispatch_request_id, p_timeout_seconds);
    RETURN jsonb_build_object(
        'success', (v_res->>'success')::boolean,
        'dispatch_request_id', v_dispatch_request_id,
        'offered_candidates_count', COALESCE((v_res->>'offers_created')::int, 0),
        'partners_offered', v_res->'partners_offered',
        'wave_number', (v_res->>'wave_number')::int,
        'diagnostic_code', v_res->>'diagnostic_code',
        'expires_at', v_res->>'expires_at'
    );
END;
$$;

-- ==============================================================================
-- PHASE 8: HARDENED ATOMIC OFFER ACCEPTANCE & CAPACITY RELEASE
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.accept_dispatch_offer(
    p_dispatch_request_id UUID,
    p_partner_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_dispatch RECORD;
    v_booking RECORD;
    v_offer RECORD;
    v_active_jobs INT;
BEGIN
    SELECT * INTO v_dispatch
    FROM public.dispatch_requests
    WHERE id = p_dispatch_request_id
    FOR UPDATE;

    IF v_dispatch IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_FOUND', 'message', 'Dispatch request does not exist.');
    END IF;

    IF v_dispatch.status = 'ACCEPTED' OR v_dispatch.assigned_partner_id IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ALREADY_ASSIGNED', 'message', 'Order was already accepted by another partner.');
    END IF;

    IF v_dispatch.status = 'CANCELLED' OR v_dispatch.status = 'EXPIRED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_EXPIRED', 'message', 'This dispatch offer has expired or was cancelled.');
    END IF;

    SELECT * INTO v_offer
    FROM public.dispatch_offers
    WHERE dispatch_request_id = p_dispatch_request_id AND partner_id = p_partner_id
    FOR UPDATE;

    IF v_offer IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'OFFER_NOT_FOUND', 'message', 'No offer found for this professional.');
    END IF;

    IF v_offer.status <> 'OFFERED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'OFFER_INACTIVE', 'message', 'Offer is no longer active (status: ' || v_offer.status || ').');
    END IF;

    IF v_offer.expires_at < NOW() THEN
        UPDATE public.dispatch_offers SET status = 'EXPIRED', updated_at = NOW() WHERE id = v_offer.id;
        RETURN jsonb_build_object('success', false, 'error', 'OFFER_EXPIRED', 'message', 'Offer acceptance time window timed out.');
    END IF;

    SELECT * INTO v_booking
    FROM public.bookings
    WHERE id = v_dispatch.booking_id
    FOR UPDATE;

    IF v_booking.partner_id IS NOT NULL AND v_booking.partner_id <> p_partner_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'ORDER_CLAIMED', 'message', 'Order already claimed.');
    END IF;

    SELECT COUNT(*) INTO v_active_jobs
    FROM public.bookings
    WHERE partner_id = p_partner_id 
      AND status IN ('PARTNER_ACCEPTED', 'PARTNER_EN_ROUTE', 'PARTNER_ARRIVED', 'SERVICE_STARTED');

    IF v_active_jobs >= 2 THEN
        RETURN jsonb_build_object('success', false, 'error', 'CAPACITY_EXCEEDED', 'message', 'Maximum active concurrent jobs reached.');
    END IF;

    -- Accept winning offer
    UPDATE public.dispatch_offers
    SET status = 'ACCEPTED', responded_at = NOW(), updated_at = NOW()
    WHERE id = v_offer.id;

    -- Mark competing offers SUPERSEDED
    UPDATE public.dispatch_offers
    SET status = 'SUPERSEDED', updated_at = NOW()
    WHERE dispatch_request_id = p_dispatch_request_id 
      AND id <> v_offer.id 
      AND status = 'OFFERED';

    -- Mark dispatch request ASSIGNED
    UPDATE public.dispatch_requests
    SET status = 'ACCEPTED',
        assigned_partner_id = p_partner_id,
        updated_at = NOW()
    WHERE id = p_dispatch_request_id;

    -- Update booking status
    UPDATE public.bookings
    SET partner_id = p_partner_id,
        status = 'PARTNER_ACCEPTED',
        updated_at = NOW()
    WHERE id = v_booking.id;

    -- Increment workload
    UPDATE public.partner_presence_sessions
    SET current_active_orders = v_active_jobs + 1,
        duty_status = CASE 
            WHEN v_active_jobs + 1 >= max_concurrent_orders THEN 'BUSY'
            ELSE duty_status 
        END,
        status = CASE 
            WHEN v_active_jobs + 1 >= max_concurrent_orders THEN 'BUSY'
            ELSE status 
        END,
        updated_at = NOW()
    WHERE partner_id = p_partner_id;

    -- Initialize tracking session with valid status 'WAITING_FOR_FIRST_LOCATION'
    INSERT INTO public.tracking_sessions (
        booking_id, partner_id, customer_id, status, started_at
    ) VALUES (
        v_booking.id, p_partner_id, v_booking.customer_id, 'WAITING_FOR_FIRST_LOCATION', NOW()
    );

    RETURN jsonb_build_object(
        'success', true,
        'booking_id', v_booking.id,
        'status', 'PARTNER_ACCEPTED',
        'partner_id', p_partner_id,
        'assigned_at', NOW()
    );
END;
$$;

-- Lifecycle transitions: automatically free capacity on completion or cancellation
CREATE OR REPLACE FUNCTION public.transition_partner_job_status(
    p_booking_id UUID,
    p_partner_id UUID,
    p_next_status TEXT,
    p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_booking RECORD;
    v_remaining_jobs INT;
BEGIN
    SELECT * INTO v_booking
    FROM public.bookings
    WHERE id = p_booking_id
    FOR UPDATE;

    IF v_booking IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'BOOKING_NOT_FOUND', 'message', 'Booking not found.');
    END IF;

    IF v_booking.partner_id <> p_partner_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'You are not the assigned professional for this booking.');
    END IF;

    -- Apply status transition
    UPDATE public.bookings
    SET status = p_next_status,
        service_completed_at = CASE WHEN p_next_status = 'SERVICE_COMPLETED' THEN NOW() ELSE service_completed_at END,
        updated_at = NOW()
    WHERE id = p_booking_id;

    -- Sync tracking session
    IF p_next_status = 'PARTNER_ARRIVED' THEN
        UPDATE public.tracking_sessions SET status = 'ARRIVED', updated_at = NOW() WHERE booking_id = p_booking_id;
    ELSIF p_next_status = 'SERVICE_STARTED' THEN
        UPDATE public.tracking_sessions SET status = 'SERVICE_STARTED', updated_at = NOW() WHERE booking_id = p_booking_id;
    ELSIF p_next_status IN ('SERVICE_COMPLETED', 'COMPLETED') THEN
        UPDATE public.tracking_sessions SET status = 'SERVICE_COMPLETED', ended_at = NOW(), updated_at = NOW() WHERE booking_id = p_booking_id;
    ELSIF p_next_status = 'CANCELLED' THEN
        UPDATE public.tracking_sessions SET status = 'CANCELLED', ended_at = NOW(), updated_at = NOW() WHERE booking_id = p_booking_id;
    END IF;

    -- Release partner capacity if completed or cancelled
    IF p_next_status IN ('SERVICE_COMPLETED', 'COMPLETED', 'CANCELLED') THEN
        SELECT COUNT(*) INTO v_remaining_jobs
        FROM public.bookings
        WHERE partner_id = p_partner_id 
          AND id <> p_booking_id
          AND status IN ('PARTNER_ACCEPTED', 'PARTNER_EN_ROUTE', 'PARTNER_ARRIVED', 'SERVICE_STARTED');

        UPDATE public.partner_presence_sessions
        SET current_active_orders = v_remaining_jobs,
            duty_status = CASE 
                WHEN v_remaining_jobs < max_concurrent_orders AND status <> 'OFFLINE' THEN 'AVAILABLE'
                ELSE duty_status 
            END,
            status = CASE 
                WHEN v_remaining_jobs < max_concurrent_orders AND status <> 'OFFLINE' THEN 'AVAILABLE'
                ELSE status 
            END,
            updated_at = NOW()
        WHERE partner_id = p_partner_id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'booking_id', p_booking_id,
        'status', p_next_status,
        'transitioned_at', NOW()
    );
END;
$$;

-- Grant permissions
GRANT EXECUTE ON FUNCTION public.rpc_set_partner_duty_status(UUID, VARCHAR, DOUBLE PRECISION, DOUBLE PRECISION, REAL) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_partner_presence_heartbeat(UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_discover_eligible_partners(UUID, DOUBLE PRECISION, DOUBLE PRECISION, INT, INT) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_dispatch_next_wave(UUID, INT) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION public.accept_dispatch_offer(UUID, UUID) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION public.transition_partner_job_status(UUID, UUID, TEXT, JSONB) TO authenticated, anon, service_role;
