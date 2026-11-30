-- ==============================================================================
-- SERVENTICA MASTER DISPATCH ENGINE — GA PRODUCTION RELEASE (FINAL CERTIFIED)
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "postgis";

-- ------------------------------------------------------------------------------
-- PREFLIGHT 1: Quarantine duplicate presence sessions before creating unique index
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    WITH ranked_sessions AS (
        SELECT id, partner_id,
               ROW_NUMBER() OVER(PARTITION BY partner_id ORDER BY last_heartbeat_at DESC NULLS LAST, created_at DESC) as rn
        FROM public.partner_presence_sessions
        WHERE ended_at IS NULL
    )
    UPDATE public.partner_presence_sessions
    SET ended_at = NOW(),
        status = 'OFFLINE',
        updated_at = NOW()
    WHERE id IN (
        SELECT id FROM ranked_sessions WHERE rn > 1
    );
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_presence_active_session 
ON public.partner_presence_sessions (partner_id) 
WHERE ended_at IS NULL;

-- ------------------------------------------------------------------------------
-- PREFLIGHT 2: Quarantine duplicate active dispatch requests before creating unique index
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    WITH ranked_requests AS (
        SELECT id, booking_id,
               ROW_NUMBER() OVER(PARTITION BY booking_id ORDER BY created_at DESC) as rn
        FROM public.dispatch_requests
        WHERE status IN ('PENDING', 'OFFERED')
    )
    UPDATE public.dispatch_requests
    SET status = 'EXPIRED',
        updated_at = NOW()
    WHERE id IN (
        SELECT id FROM ranked_requests WHERE rn > 1
    );
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_dispatch_booking
ON public.dispatch_requests (booking_id)
WHERE status IN ('PENDING', 'OFFERED');

-- ------------------------------------------------------------------------------
-- PREFLIGHT 3: Quarantine duplicate offers and create unique constraint for ON CONFLICT
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    WITH ranked_offers AS (
        SELECT id, dispatch_request_id, partner_id,
               ROW_NUMBER() OVER(PARTITION BY dispatch_request_id, partner_id ORDER BY created_at DESC) as rn
        FROM public.dispatch_offers
    )
    DELETE FROM public.dispatch_offers
    WHERE id IN (
        SELECT id FROM ranked_offers WHERE rn > 1
    );
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_dispatch_offer_request_partner
ON public.dispatch_offers (dispatch_request_id, partner_id);

-- Ensure GiST spatial indexes exist
CREATE INDEX IF NOT EXISTS idx_partner_presence_location_gist 
ON public.partner_presence_sessions USING GIST (location);

CREATE INDEX IF NOT EXISTS idx_dispatch_requests_pickup_gist 
ON public.dispatch_requests USING GIST (pickup_location);

-- Safe targeted drops (NO CASCADE)
DROP FUNCTION IF EXISTS public.accept_dispatch_offer(UUID, UUID);
DROP FUNCTION IF EXISTS public.reject_dispatch_offer(UUID, UUID, TEXT);
DROP FUNCTION IF EXISTS public.reject_dispatch_offer(UUID, UUID);
DROP FUNCTION IF EXISTS public.rpc_dispatch_next_wave(UUID, INT);
DROP FUNCTION IF EXISTS public.rpc_dispatch_next_wave(UUID);
DROP FUNCTION IF EXISTS public.rpc_diagnose_partner_candidates(UUID, DOUBLE PRECISION, DOUBLE PRECISION, INT);
DROP FUNCTION IF EXISTS public.rpc_discover_eligible_partners(UUID, DOUBLE PRECISION, DOUBLE PRECISION, INT, INT);
DROP FUNCTION IF EXISTS public.scan_and_dispatch_partners(UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, INT, INT);
DROP FUNCTION IF EXISTS public.create_instant_dispatch_wave(UUID, UUID, NUMERIC, NUMERIC, INT, INT);
DROP FUNCTION IF EXISTS public.rpc_dispatch_sweep_timeouts();
DROP FUNCTION IF EXISTS public.rpc_dispatch_sweep_timeouts(INT);


-- ==============================================================================
-- 1. DIAGNOSE & RANK CANDIDATES (GiST ST_DWithin Accelerated)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.rpc_diagnose_partner_candidates(
    p_service_id UUID,
    p_customer_lat DOUBLE PRECISION,
    p_customer_lng DOUBLE PRECISION,
    p_radius_meters INT DEFAULT 5000
)
RETURNS TABLE (
    partner_id UUID,
    full_name TEXT,
    presence_status TEXT,
    distance_meters INT,
    distance_km NUMERIC,
    in_radius BOOLEAN,
    has_skill BOOLEAN,
    is_verified BOOLEAN,
    heartbeat_fresh BOOLEAN,
    active_orders INT,
    max_orders INT,
    has_capacity BOOLEAN,
    is_eligible BOOLEAN,
    rejection_reasons TEXT[],
    ranking_score NUMERIC(5,2)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_customer_geom GEOGRAPHY;
BEGIN
    IF p_customer_lat IS NULL OR p_customer_lng IS NULL OR
       p_customer_lat < -90.0 OR p_customer_lat > 90.0 OR
       p_customer_lng < -180.0 OR p_customer_lng > 180.0 THEN
        RAISE EXCEPTION 'Invalid customer coordinates: (%, %)', p_customer_lat, p_customer_lng;
    END IF;

    v_customer_geom := ST_SetSRID(ST_MakePoint(p_customer_lng, p_customer_lat), 4326)::geography;

    RETURN QUERY
    WITH candidate_sessions AS (
        SELECT 
            ps.partner_id,
            ps.status,
            ps.location,
            COALESCE(ps.current_active_orders, 0) AS current_active_orders,
            COALESCE(ps.max_concurrent_orders, 1) AS max_concurrent_orders,
            ps.last_heartbeat_at
        FROM public.partner_presence_sessions ps
        WHERE ps.ended_at IS NULL
          AND ps.location IS NOT NULL
          AND ST_DWithin(ps.location, v_customer_geom, p_radius_meters)
    ),
    eval_candidates AS (
        SELECT
            p.id AS p_id,
            p.full_name AS p_name,
            COALESCE(p.rating, 3.8) AS p_rating,
            COALESCE(p.is_active, FALSE) AS p_active,
            COALESCE(p.is_verified, FALSE) AS p_verified,
            COALESCE(cs.status, 'OFFLINE') AS p_status,
            COALESCE(cs.current_active_orders, 0) AS p_current_orders,
            COALESCE(cs.max_concurrent_orders, 1) AS p_max_orders,
            cs.last_heartbeat_at AS p_hb,
            ROUND(ST_Distance(cs.location, v_customer_geom))::INT AS p_dist,
            -- STRICT SKILL VERIFICATION: ONLY FROM NORMALIZED SKILLS TABLE
            EXISTS (
                SELECT 1 FROM public.professional_service_skills pss
                WHERE pss.professional_id = p.id 
                  AND pss.service_id = p_service_id 
                  AND pss.is_active = TRUE
            ) AS p_skill,
            COALESCE((
                SELECT EXTRACT(EPOCH FROM (NOW() - b.updated_at)) / 60.0
                FROM public.bookings b
                WHERE b.partner_id = p.id 
                  AND b.status IN ('SERVICE_COMPLETED', 'COMPLETED', 'CLOSED')
                ORDER BY b.updated_at DESC LIMIT 1
            ), 180.0) AS p_idle_minutes
        FROM candidate_sessions cs
        JOIN public.professionals p ON p.id = cs.partner_id
    )
    SELECT
        ec.p_id AS partner_id,
        ec.p_name AS full_name,
        ec.p_status AS presence_status,
        ec.p_dist AS distance_meters,
        ROUND((ec.p_dist::NUMERIC / 1000.0), 2) AS distance_km,
        (ec.p_dist <= p_radius_meters) AS in_radius,
        ec.p_skill AS has_skill,
        (ec.p_active AND ec.p_verified) AS is_verified,
        (ec.p_hb IS NOT NULL AND ec.p_hb >= (NOW() - INTERVAL '120 seconds')) AS heartbeat_fresh,
        ec.p_current_orders AS active_orders,
        ec.p_max_orders AS max_orders,
        (ec.p_current_orders < ec.p_max_orders) AS has_capacity,
        (
            ec.p_active AND ec.p_verified AND
            ec.p_status = 'AVAILABLE' AND
            ec.p_dist <= p_radius_meters AND
            ec.p_skill AND
            ec.p_current_orders < ec.p_max_orders AND
            (ec.p_hb IS NOT NULL AND ec.p_hb >= (NOW() - INTERVAL '120 seconds'))
        ) AS is_eligible,
        ARRAY_REMOVE(ARRAY[
            CASE WHEN NOT (ec.p_active AND ec.p_verified) THEN 'ACCOUNT_NOT_VERIFIED' ELSE NULL END,
            CASE WHEN ec.p_status <> 'AVAILABLE' THEN 'PARTNER_' || UPPER(ec.p_status) ELSE NULL END,
            CASE WHEN NOT ec.p_skill THEN 'SKILL_MISMATCH' ELSE NULL END,
            CASE WHEN ec.p_current_orders >= ec.p_max_orders THEN 'CAPACITY_FULL' ELSE NULL END,
            CASE WHEN (ec.p_hb IS NULL OR ec.p_hb < (NOW() - INTERVAL '120 seconds')) THEN 'STALE_HEARTBEAT' ELSE NULL END
        ], NULL) AS rejection_reasons,
        ROUND(
            (GREATEST(0.0, (1.0 - (ec.p_dist::NUMERIC / GREATEST(1.0, p_radius_meters::NUMERIC)))) * 45.0) +
            (LEAST(1.0, (ec.p_idle_minutes / 60.0)) * 20.0) +
            ((LEAST(5.0, GREATEST(1.0, ec.p_rating)) / 5.0) * 20.0) +
            (((ec.p_max_orders - ec.p_current_orders)::NUMERIC / GREATEST(1.0, ec.p_max_orders::NUMERIC)) * 15.0),
            2
        ) AS ranking_score
    FROM eval_candidates ec
    ORDER BY
        (
            ec.p_active AND ec.p_verified AND
            ec.p_status = 'AVAILABLE' AND
            ec.p_skill AND
            ec.p_current_orders < ec.p_max_orders AND
            ec.p_hb >= (NOW() - INTERVAL '120 seconds')
        ) DESC NULLS LAST,
        ranking_score DESC,
        distance_meters ASC,
        ec.p_id ASC;
END;
$$;


-- ==============================================================================
-- 2. PARTNER DISCOVERY COMPATIBILITY WRAPPER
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
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT d.partner_id, d.full_name, d.distance_meters, d.ranking_score,
           d.active_orders, COALESCE(p.rating, 3.8)::NUMERIC(3,2), p.phone
    FROM public.rpc_diagnose_partner_candidates(
        p_service_id, p_customer_lat, p_customer_lng, p_radius_meters
    ) d
    JOIN public.professionals p ON p.id = d.partner_id
    WHERE d.is_eligible
    ORDER BY d.ranking_score DESC, d.distance_meters ASC, d.partner_id ASC
    LIMIT p_limit;
$$;


-- ==============================================================================
-- 3. DISPATCH NEXT WAVE (STRICT 5KM -> 10KM -> 15KM PROGRESSION)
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
    v_req public.dispatch_requests%ROWTYPE;
    v_wave INT;
    v_radius INT;
    v_ranked JSONB;
    v_total INT;
    v_count INT;
    v_partner_id UUID;
    v_offer_id UUID;
    v_distance INT;
    v_score NUMERIC;
    v_expires_at TIMESTAMPTZ;
    v_targets JSONB;
    v_code TEXT;
    v_radius_ladder INT[] := ARRAY[5000, 10000, 15000];
    v_ladder_idx INT := 1;
    v_sanitized_ttl INT;
BEGIN
    v_sanitized_ttl := LEAST(120, GREATEST(15, COALESCE(p_offer_ttl_seconds, 45)));

    -- 1. CONSISTENT LOCK ORDER: dispatch_requests (FOR UPDATE)
    SELECT * INTO v_req FROM public.dispatch_requests
    WHERE id = p_dispatch_request_id FOR UPDATE;

    IF NOT FOUND OR v_req.status NOT IN ('PENDING', 'OFFERED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_ACTIVE');
    END IF;

    -- Concurrency check: don't overwrite live unexpired offer
    IF EXISTS (
        SELECT 1 FROM public.dispatch_offers
        WHERE dispatch_request_id = v_req.id AND status = 'OFFERED' AND expires_at > clock_timestamp()
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'ACTIVE_OFFER_EXISTS');
    END IF;

    -- 2. CONSISTENT LOCK ORDER: dispatch_offers (FOR UPDATE)
    UPDATE public.dispatch_offers
    SET status = 'EXPIRED', updated_at = NOW()
    WHERE dispatch_request_id = v_req.id AND status = 'OFFERED';

    v_wave := COALESCE(v_req.current_wave, 0) + 1;

    -- Map radius strictly to ladder index
    IF COALESCE(v_req.search_radius_meters, 5000) <= 5000 THEN
        v_ladder_idx := 1;
    ELSIF v_req.search_radius_meters <= 10000 THEN
        v_ladder_idx := 2;
    ELSE
        v_ladder_idx := 3;
    END IF;

    WHILE v_ladder_idx <= 3 LOOP
        v_radius := v_radius_ladder[v_ladder_idx];

        WITH candidates AS (
            SELECT d.*, EXISTS (
                SELECT 1 FROM public.dispatch_offers o
                WHERE o.dispatch_request_id = v_req.id AND o.partner_id = d.partner_id
            ) AS already_offered
            FROM public.rpc_diagnose_partner_candidates(
                v_req.service_id, v_req.pickup_latitude::double precision, v_req.pickup_longitude::double precision, v_radius
            ) d
        )
        SELECT 
            COUNT(*)::INT,
            COUNT(*) FILTER (WHERE is_eligible AND NOT already_offered)::INT,
            COALESCE(jsonb_agg(jsonb_build_object(
                'partner_id', partner_id, 'name', c.full_name, 'status', presence_status,
                'distance_meters', distance_meters, 'score', ranking_score,
                'eligible', (is_eligible AND NOT already_offered),
                'reasons', CASE WHEN already_offered THEN array_append(rejection_reasons, 'ALREADY_OFFERED')
                                ELSE rejection_reasons END
            ) ORDER BY (is_eligible AND NOT already_offered) DESC NULLS LAST,
                       ranking_score DESC NULLS LAST, distance_meters ASC, partner_id ASC), '[]'::jsonb)
        INTO v_total, v_count, v_ranked
        FROM candidates c;

        v_targets := '[]'::jsonb;
        IF v_count > 0 THEN
            v_partner_id := (v_ranked->0->>'partner_id')::UUID;
            v_distance := (v_ranked->0->>'distance_meters')::INT;
            v_score := (v_ranked->0->>'score')::NUMERIC;
            v_expires_at := clock_timestamp() + make_interval(secs => v_sanitized_ttl);

            INSERT INTO public.dispatch_offers (
                dispatch_request_id, partner_id, wave_number, status, estimated_eta_minutes,
                straight_line_distance_km, ranking_score, expires_at
            ) VALUES (
                v_req.id, v_partner_id, v_wave, 'OFFERED',
                GREATEST(8, LEAST(45, ROUND(v_distance / 1000.0 * 3 + 5)::INT)),
                ROUND(v_distance / 1000.0, 2), v_score, v_expires_at
            )
            ON CONFLICT (dispatch_request_id, partner_id) DO UPDATE SET
                status = 'OFFERED',
                wave_number = EXCLUDED.wave_number,
                ranking_score = EXCLUDED.ranking_score,
                estimated_eta_minutes = EXCLUDED.estimated_eta_minutes,
                straight_line_distance_km = EXCLUDED.straight_line_distance_km,
                expires_at = EXCLUDED.expires_at,
                updated_at = NOW()
            RETURNING id INTO v_offer_id;

            v_targets := jsonb_build_array(jsonb_build_object(
                'offer_id', v_offer_id, 'partner_id', v_partner_id, 'full_name', v_ranked->0->>'name',
                'distance_meters', v_distance, 'score', v_score
            ));
            v_code := 'OFFERS_DISPATCHED';

            INSERT INTO public.dispatch_scan_logs (
                booking_id, service_id, pickup_lat, pickup_lng, wave_number, scanned_radius_km,
                total_candidates_scanned, eligible_candidates_count, diagnostic_code, details
            ) VALUES (
                v_req.booking_id, v_req.service_id, v_req.pickup_latitude, v_req.pickup_longitude,
                v_wave, (v_radius / 1000.0), v_total, v_count, v_code,
                jsonb_build_object('dispatch_request_id', v_req.id, 'candidates', v_ranked,
                    'partners_offered', v_targets, 'expires_at', v_expires_at, 'radius_ladder_step', v_ladder_idx)
            );

            EXIT;
        ELSE
            v_code := CASE WHEN v_ladder_idx = 3 THEN 'MAX_WAVES_EXHAUSTED' ELSE 'RADIUS_EXPANDED' END;
            
            INSERT INTO public.dispatch_scan_logs (
                booking_id, service_id, pickup_lat, pickup_lng, wave_number, scanned_radius_km,
                total_candidates_scanned, eligible_candidates_count, diagnostic_code, details
            ) VALUES (
                v_req.booking_id, v_req.service_id, v_req.pickup_latitude, v_req.pickup_longitude,
                v_wave, (v_radius / 1000.0), v_total, 0, v_code,
                jsonb_build_object('dispatch_request_id', v_req.id, 'candidates', v_ranked, 'radius_ladder_step', v_ladder_idx)
            );

            v_ladder_idx := v_ladder_idx + 1;
        END IF;
    END LOOP;

    IF v_offer_id IS NOT NULL THEN
        UPDATE public.dispatch_requests
        SET status = 'OFFERED', current_wave = v_wave, search_radius_meters = v_radius,
            expires_at = v_expires_at, updated_at = NOW()
        WHERE id = v_req.id;

        UPDATE public.bookings 
        SET status = 'SEARCHING_PARTNER', updated_at = NOW()
        WHERE id = v_req.booking_id AND status IN ('CONFIRMED', 'DRAFT', 'PENDING_PAYMENT');
    ELSE
        UPDATE public.dispatch_requests
        SET status = 'EXPIRED', current_wave = v_wave, search_radius_meters = 15000, updated_at = NOW()
        WHERE id = v_req.id;

        UPDATE public.bookings 
        SET status = 'NO_PARTNER_FOUND', updated_at = NOW()
        WHERE id = v_req.booking_id AND status IN ('CONFIRMED', 'SEARCHING_PARTNER', 'DRAFT', 'PENDING_PAYMENT');
    END IF;

    RETURN jsonb_build_object(
        'success', (v_offer_id IS NOT NULL),
        'dispatch_request_id', v_req.id,
        'wave_number', v_wave,
        'scanned_radius_meters', v_radius,
        'offers_created', CASE WHEN v_offer_id IS NULL THEN 0 ELSE 1 END,
        'partners_offered', COALESCE(v_targets, '[]'::jsonb),
        'expires_at', v_expires_at,
        'diagnostic_code', v_code
    );
END;
$$;


-- ==============================================================================
-- 4. ACCEPT DISPATCH OFFER (Global Lock Sequence & Strict Verification)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.accept_dispatch_offer(
    p_dispatch_request_id UUID,
    p_partner_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_uid UUID;
    v_actual_partner_id UUID;
    v_dispatch RECORD;
    v_offer RECORD;
    v_session RECORD;
    v_booking RECORD;
    v_prof RECORD;
BEGIN
    v_caller_uid := auth.uid();
    
    IF v_caller_uid IS NOT NULL THEN
        SELECT id INTO v_actual_partner_id FROM public.professionals WHERE user_id = v_caller_uid;
        IF v_actual_partner_id IS NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED_PARTNER');
        END IF;
    ELSE
        v_actual_partner_id := p_partner_id;
    END IF;

    IF v_actual_partner_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'MISSING_PARTNER_IDENTITY');
    END IF;

    -- 1. LOCK ORDER #1: dispatch_requests (FOR UPDATE)
    SELECT * INTO v_dispatch
    FROM public.dispatch_requests
    WHERE id = p_dispatch_request_id
    FOR UPDATE;

    IF v_dispatch IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_FOUND');
    END IF;

    IF v_dispatch.status = 'ACCEPTED' AND v_dispatch.assigned_partner_id = v_actual_partner_id THEN
        RETURN jsonb_build_object('success', true, 'status', 'ACCEPTED', 'booking_id', v_dispatch.booking_id, 'idempotent', true);
    END IF;

    IF v_dispatch.status = 'ACCEPTED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'ORDER_ALREADY_ACCEPTED');
    END IF;

    -- 2. LOCK ORDER #2: dispatch_offers (FOR UPDATE)
    SELECT * INTO v_offer
    FROM public.dispatch_offers
    WHERE dispatch_request_id = p_dispatch_request_id 
      AND partner_id = v_actual_partner_id
    FOR UPDATE;

    IF v_offer IS NULL OR v_offer.status <> 'OFFERED' OR v_offer.expires_at <= clock_timestamp() THEN
        RETURN jsonb_build_object('success', false, 'error', 'OFFER_EXPIRED_OR_INVALID');
    END IF;

    -- 3. LOCK ORDER #3: partner_presence_sessions (FOR UPDATE)
    SELECT * INTO v_session
    FROM public.partner_presence_sessions
    WHERE partner_id = v_actual_partner_id AND ended_at IS NULL
    FOR UPDATE;

    IF v_session IS NULL OR v_session.status <> 'AVAILABLE' THEN
        RETURN jsonb_build_object('success', false, 'error', 'PARTNER_NOT_AVAILABLE');
    END IF;

    IF v_session.current_active_orders >= v_session.max_concurrent_orders THEN
        RETURN jsonb_build_object('success', false, 'error', 'CAPACITY_EXCEEDED');
    END IF;

    IF v_session.last_heartbeat_at < (NOW() - INTERVAL '120 seconds') THEN
        RETURN jsonb_build_object('success', false, 'error', 'STALE_HEARTBEAT');
    END IF;

    -- 4. Full eligibility re-check at acceptance
    SELECT * INTO v_prof FROM public.professionals WHERE id = v_actual_partner_id;
    IF v_prof IS NULL OR NOT v_prof.is_active OR NOT v_prof.is_verified THEN
        RETURN jsonb_build_object('success', false, 'error', 'PARTNER_NOT_VERIFIED');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.professional_service_skills
        WHERE professional_id = v_actual_partner_id 
          AND service_id = v_dispatch.service_id 
          AND is_active = TRUE
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'SKILL_INACTIVE');
    END IF;

    SELECT * INTO v_booking FROM public.bookings WHERE id = v_dispatch.booking_id FOR UPDATE;
    IF v_booking IS NULL OR v_booking.status IN ('CANCELLED', 'COMPLETED', 'SERVICE_COMPLETED', 'PARTNER_ACCEPTED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'BOOKING_NO_LONGER_AVAILABLE');
    END IF;

    -- 5. Commit mutations
    UPDATE public.dispatch_offers
    SET status = 'ACCEPTED', responded_at = NOW(), updated_at = NOW()
    WHERE id = v_offer.id;

    UPDATE public.dispatch_offers
    SET status = 'CANCELLED', updated_at = NOW()
    WHERE dispatch_request_id = p_dispatch_request_id AND id <> v_offer.id AND status = 'OFFERED';

    UPDATE public.dispatch_requests
    SET status = 'ACCEPTED', assigned_partner_id = v_actual_partner_id, completed_at = NOW(), updated_at = NOW()
    WHERE id = p_dispatch_request_id;

    UPDATE public.bookings
    SET status = 'PARTNER_ACCEPTED', partner_id = v_actual_partner_id, updated_at = NOW()
    WHERE id = v_dispatch.booking_id;

    UPDATE public.partner_presence_sessions
    SET current_active_orders = current_active_orders + 1, updated_at = NOW()
    WHERE id = v_session.id;

    RETURN jsonb_build_object(
        'success', true,
        'booking_id', v_dispatch.booking_id,
        'partner_id', v_actual_partner_id,
        'status', 'ACCEPTED'
    );
END;
$$;


-- ==============================================================================
-- 5. REJECT DISPATCH OFFER (Global Lock Sequence & Immediate Cascade)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.reject_dispatch_offer(
    p_dispatch_request_id UUID,
    p_partner_id UUID DEFAULT NULL,
    p_reason TEXT DEFAULT 'DECLINED'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_uid UUID;
    v_actual_partner_id UUID;
    v_dispatch RECORD;
    v_offer RECORD;
    v_next_res JSONB;
BEGIN
    v_caller_uid := auth.uid();
    
    IF v_caller_uid IS NOT NULL THEN
        SELECT id INTO v_actual_partner_id FROM public.professionals WHERE user_id = v_caller_uid;
    ELSE
        v_actual_partner_id := p_partner_id;
    END IF;

    IF v_actual_partner_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED_PARTNER');
    END IF;

    -- 1. LOCK ORDER #1: dispatch_requests (FOR UPDATE)
    SELECT * INTO v_dispatch
    FROM public.dispatch_requests
    WHERE id = p_dispatch_request_id
    FOR UPDATE;

    IF v_dispatch IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_FOUND');
    END IF;

    -- 2. LOCK ORDER #2: dispatch_offers (FOR UPDATE)
    SELECT * INTO v_offer
    FROM public.dispatch_offers
    WHERE dispatch_request_id = p_dispatch_request_id 
      AND partner_id = v_actual_partner_id 
      AND status = 'OFFERED'
    FOR UPDATE;

    IF v_offer IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'OFFER_NOT_ACTIVE');
    END IF;

    UPDATE public.dispatch_offers
    SET status = 'REJECTED',
        rejection_reason = SUBSTRING(COALESCE(p_reason, 'DECLINED'), 1, 200),
        responded_at = NOW(),
        updated_at = NOW()
    WHERE id = v_offer.id;

    -- 3. Immediate cascade
    v_next_res := public.rpc_dispatch_next_wave(p_dispatch_request_id, 45);

    RETURN jsonb_build_object(
        'success', true,
        'message', 'Offer rejected. Next wave dispatched.',
        'next_wave', v_next_res
    );
END;
$$;


-- ==============================================================================
-- 6. BOUNDED TIMEOUT WATCHDOG WORKER (Deadlock-Free Lock Hierarchy)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.rpc_dispatch_sweep_timeouts(p_batch_limit INT DEFAULT 50)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_expired RECORD;
    v_processed_count INT := 0;
    v_sanitized_batch INT;
BEGIN
    v_sanitized_batch := LEAST(100, GREATEST(1, COALESCE(p_batch_limit, 50)));

    -- Alias changed from reserved keyword "do" to "d_off"
    FOR v_expired IN
        SELECT dr.id AS request_id
        FROM public.dispatch_requests dr
        WHERE dr.status = 'OFFERED'
          AND EXISTS (
              SELECT 1 FROM public.dispatch_offers d_off
              WHERE d_off.dispatch_request_id = dr.id 
                AND d_off.status = 'OFFERED' 
                AND d_off.expires_at <= clock_timestamp()
          )
        ORDER BY dr.expires_at ASC
        LIMIT v_sanitized_batch
        FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE public.dispatch_offers
        SET status = 'EXPIRED', updated_at = NOW()
        WHERE dispatch_request_id = v_expired.request_id AND status = 'OFFERED';

        PERFORM public.rpc_dispatch_next_wave(v_expired.request_id, 45);
        v_processed_count := v_processed_count + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'expired_swept_count', v_processed_count,
        'timestamp', NOW()
    );
END;
$$;


-- ==============================================================================
-- 7. ORDER-TO-DISPATCH ENTRYPOINTS (Strict 5000m Initialization)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.scan_and_dispatch_partners(
    p_booking_id UUID,
    p_service_id UUID,
    p_pickup_lat NUMERIC,
    p_pickup_lng NUMERIC,
    p_initial_radius_km NUMERIC DEFAULT 5.0,
    p_max_radius_km NUMERIC DEFAULT 15.0,
    p_max_candidates INTEGER DEFAULT 1,
    p_timeout_seconds INTEGER DEFAULT 45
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
        RETURN jsonb_build_object('success', false, 'error', 'BOOKING_NOT_FOUND');
    END IF;

    -- Concurrency-safe upsert using unique index uq_active_dispatch_booking
    INSERT INTO public.dispatch_requests (
        booking_id, service_id, customer_id, address_id,
        pickup_latitude, pickup_longitude,
        pickup_location,
        search_radius_meters, -- ALWAYS INITIALIZE AT 5000 METERS
        status, current_wave, max_waves, timeout_seconds, expires_at
    ) VALUES (
        p_booking_id, p_service_id, v_customer_id, v_address_id,
        p_pickup_lat, p_pickup_lng,
        ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::geography,
        5000,
        'OFFERED', 0, 3, p_timeout_seconds, NOW() + (p_timeout_seconds || ' seconds')::INTERVAL
    )
    ON CONFLICT (booking_id) WHERE status IN ('PENDING', 'OFFERED') DO NOTHING
    RETURNING id INTO v_dispatch_request_id;

    IF v_dispatch_request_id IS NULL THEN
        SELECT id INTO v_dispatch_request_id
        FROM public.dispatch_requests
        WHERE booking_id = p_booking_id AND status IN ('PENDING', 'OFFERED')
        LIMIT 1;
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

CREATE OR REPLACE FUNCTION public.create_instant_dispatch_wave(
    p_booking_id UUID,
    p_service_id UUID,
    p_pickup_lat NUMERIC,
    p_pickup_lng NUMERIC,
    p_max_candidates INTEGER DEFAULT 1,
    p_timeout_seconds INTEGER DEFAULT 45
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN public.scan_and_dispatch_partners(
        p_booking_id => p_booking_id,
        p_service_id => p_service_id,
        p_pickup_lat => p_pickup_lat,
        p_pickup_lng => p_pickup_lng,
        p_initial_radius_km => 5.0,
        p_max_radius_km => 15.0,
        p_max_candidates => p_max_candidates,
        p_timeout_seconds => p_timeout_seconds
    );
END;
$$;


-- ==============================================================================
-- 8. SECURITY PERMISSIONS & ROLE GRANTS
-- ==============================================================================
-- Revoke all permissions from anonymous and public callers
REVOKE ALL ON FUNCTION public.rpc_diagnose_partner_candidates(UUID, DOUBLE PRECISION, DOUBLE PRECISION, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_discover_eligible_partners(UUID, DOUBLE PRECISION, DOUBLE PRECISION, INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_dispatch_next_wave(UUID, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.scan_and_dispatch_partners(UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_instant_dispatch_wave(UUID, UUID, NUMERIC, NUMERIC, INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_dispatch_sweep_timeouts(INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_dispatch_offer(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_dispatch_offer(UUID, UUID, TEXT) FROM PUBLIC, anon;

-- Authenticated partners only execute accept/reject
GRANT EXECUTE ON FUNCTION public.accept_dispatch_offer(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reject_dispatch_offer(UUID, UUID, TEXT) TO authenticated, service_role;

-- Administrative & Dispatch functions strictly for service_role
GRANT EXECUTE ON FUNCTION public.scan_and_dispatch_partners(UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_instant_dispatch_wave(UUID, UUID, NUMERIC, NUMERIC, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_diagnose_partner_candidates(UUID, DOUBLE PRECISION, DOUBLE PRECISION, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_discover_eligible_partners(UUID, DOUBLE PRECISION, DOUBLE PRECISION, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_dispatch_next_wave(UUID, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_dispatch_sweep_timeouts(INT) TO service_role;

-- ------------------------------------------------------------------------------
-- 9. SCHEDULE AUTOMATIC WATCHDOG CRON (Safe delimiter & pg_cron check)
-- ------------------------------------------------------------------------------
DO $cron_outer$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.unschedule('dispatch-timeout-sweep-job');
        PERFORM cron.schedule(
            'dispatch-timeout-sweep-job',
            '* * * * *',
            $cron_cmd$SELECT public.rpc_dispatch_sweep_timeouts(50);$cron_cmd$
        );
    END IF;
END $cron_outer$;
