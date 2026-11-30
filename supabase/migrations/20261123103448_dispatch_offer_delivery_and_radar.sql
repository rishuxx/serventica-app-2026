CREATE OR REPLACE FUNCTION public.rpc_diagnose_partner_candidates(
    p_service_id UUID,
    p_customer_lat DOUBLE PRECISION,
    p_customer_lng DOUBLE PRECISION,
    p_radius_meters INT DEFAULT 10000
)
RETURNS TABLE (
    partner_id UUID,
    full_name TEXT,
    phone TEXT,
    presence_status TEXT,
    distance_meters INT,
    distance_km NUMERIC(6,2),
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
    eval_candidates AS (
        SELECT
            p.id AS p_id,
            p.full_name AS p_name,
            p.phone AS p_phone,
            COALESCE(p.rating, 4.8) AS p_rating,
            p.is_active AS p_active,
            p.is_verified AS p_verified,
            COALESCE(lp.status, 'OFFLINE') AS p_status,
            COALESCE(lp.current_active_orders, 0) AS p_current_orders,
            COALESCE(lp.max_concurrent_orders, 1) AS p_max_orders,
            lp.last_heartbeat_at AS p_hb,
            CASE
                WHEN lp.location IS NOT NULL THEN ROUND(ST_Distance(lp.location, v_customer_geom))::INT
                WHEN lp.current_latitude IS NOT NULL AND lp.current_longitude IS NOT NULL THEN
                    ROUND(ST_Distance(ST_SetSRID(ST_MakePoint(lp.current_longitude, lp.current_latitude), 4326)::geography, v_customer_geom))::INT
                ELSE NULL
            END AS p_dist,
            -- Skill matching
            (
                EXISTS (
                    SELECT 1 FROM public.professional_service_skills pss
                    WHERE pss.professional_id = p.id AND pss.service_id = p_service_id AND pss.is_active = TRUE
                )
                OR p.metadata->'skills' ? p_service_id::text
                OR (v_service_slug IS NOT NULL AND p.metadata->'skills' ? v_service_slug)
                OR (v_service_name IS NOT NULL AND p.metadata->'skills' ? v_service_name)
            ) AS p_skill
        FROM public.professionals p
        LEFT JOIN latest_partner_presence lp ON lp.partner_id = p.id
    )
    SELECT
        ec.p_id AS partner_id,
        ec.p_name AS full_name,
        ec.p_phone AS phone,
        ec.p_status AS presence_status,
        COALESCE(ec.p_dist, -1) AS distance_meters,
        ROUND((COALESCE(ec.p_dist, 0)::NUMERIC / 1000.0), 2) AS distance_km,
        (ec.p_dist IS NOT NULL AND ec.p_dist <= p_radius_meters) AS in_radius,
        ec.p_skill AS has_skill,
        (ec.p_active AND ec.p_verified) AS is_verified,
        (ec.p_hb IS NOT NULL AND ec.p_hb >= (NOW() - INTERVAL '120 minutes')) AS heartbeat_fresh,
        ec.p_current_orders AS active_orders,
        ec.p_max_orders AS max_orders,
        (ec.p_current_orders < ec.p_max_orders) AS has_capacity,
        -- Combined is_eligible boolean
        (
            ec.p_active AND ec.p_verified AND
            ec.p_status = 'AVAILABLE' AND
            ec.p_dist IS NOT NULL AND ec.p_dist <= p_radius_meters AND
            ec.p_skill AND
            ec.p_current_orders < ec.p_max_orders AND
            (ec.p_hb IS NOT NULL AND ec.p_hb >= (NOW() - INTERVAL '120 minutes'))
        ) AS is_eligible,
        -- Aggregate explicit rejection reasons
        ARRAY_REMOVE(ARRAY[
            CASE WHEN NOT (ec.p_active AND ec.p_verified) THEN 'ACCOUNT_NOT_VERIFIED' ELSE NULL END,
            CASE WHEN ec.p_status <> 'AVAILABLE' THEN 'PARTNER_' || UPPER(ec.p_status) ELSE NULL END,
            CASE WHEN ec.p_dist IS NULL THEN 'NO_GPS_LOCATION' ELSE NULL END,
            CASE WHEN ec.p_dist IS NOT NULL AND ec.p_dist > p_radius_meters THEN 'OUTSIDE_SEARCH_RADIUS' ELSE NULL END,
            CASE WHEN NOT ec.p_skill THEN 'SKILL_MISMATCH' ELSE NULL END,
            CASE WHEN ec.p_current_orders >= ec.p_max_orders THEN 'CAPACITY_FULL' ELSE NULL END,
            CASE WHEN (ec.p_hb IS NULL OR ec.p_hb < (NOW() - INTERVAL '120 minutes')) THEN 'STALE_HEARTBEAT' ELSE NULL END
        ], NULL) AS rejection_reasons,
        -- Calculated ranking score
        CASE WHEN ec.p_dist IS NOT NULL THEN
            ROUND(
                (GREATEST(0, (1.0 - (ec.p_dist::NUMERIC / GREATEST(1, p_radius_meters)::NUMERIC)) * 100) * 0.40) +
                (((ec.p_max_orders - ec.p_current_orders)::NUMERIC / GREATEST(1, ec.p_max_orders)::NUMERIC * 100) * 0.20) +
                ((ec.p_rating::NUMERIC / 5.0 * 100) * 0.15) +
                (GREATEST(0, (10 - ec.p_current_orders * 5)::NUMERIC / 10.0 * 100) * 0.15) +
                (10.00),
                2
            )
        ELSE 0.00 END AS ranking_score
    FROM eval_candidates ec
    ORDER BY
        (
            ec.p_active AND ec.p_verified AND
            ec.p_status = 'AVAILABLE' AND
            ec.p_dist IS NOT NULL AND ec.p_dist <= p_radius_meters AND
            ec.p_skill AND
            ec.p_current_orders < ec.p_max_orders AND
            ec.p_hb >= (NOW() - INTERVAL '120 minutes')
        ) DESC NULLS LAST,
        ranking_score DESC,
        distance_meters ASC, ec.p_id;
END;
$$;


CREATE OR REPLACE FUNCTION public.rpc_discover_eligible_partners(
    p_service_id UUID,
    p_customer_lat DOUBLE PRECISION,
    p_customer_lng DOUBLE PRECISION,
    p_radius_meters INT DEFAULT 5000,
    p_limit INT DEFAULT 5
)
RETURNS TABLE (
    partner_id UUID, full_name TEXT, distance_meters INT, calculated_score NUMERIC(5,2),
    current_active_orders INT, rating NUMERIC(3,2), phone TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT d.partner_id, d.full_name, d.distance_meters, d.ranking_score,
           d.active_orders, coalesce(p.rating, 4.8)::numeric(3,2), d.phone
    FROM public.rpc_diagnose_partner_candidates(
        p_service_id, p_customer_lat, p_customer_lng, p_radius_meters
    ) d
    JOIN public.professionals p ON p.id = d.partner_id
    WHERE d.is_eligible
    ORDER BY d.ranking_score DESC, d.distance_meters, d.partner_id
    LIMIT p_limit;
$$;

ALTER TABLE public.dispatch_offers
    ADD COLUMN IF NOT EXISTS broadcast_queued_at timestamptz,
    ADD COLUMN IF NOT EXISTS popup_displayed_at timestamptz;

-- Broadcast carries only a wake-up signal. The app loads current offer details from the database.
CREATE OR REPLACE FUNCTION public.trg_fn_broadcast_dispatch_offer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.status = 'OFFERED' AND
       (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.wave_number <> NEW.wave_number) THEN
        NEW.popup_displayed_at := NULL;
        NEW.broadcast_queued_at := NULL;
        PERFORM realtime.send(
            jsonb_build_object('offer_id', NEW.id, 'partner_id', NEW.partner_id),
            'OFFER_CREATED', 'partner:offers:' || NEW.partner_id, false
        );
        NEW.broadcast_queued_at := clock_timestamp();
    END IF;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Dispatch offer % broadcast could not be queued: %', NEW.id, SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_broadcast_dispatch_offer ON public.dispatch_offers;
CREATE TRIGGER trg_broadcast_dispatch_offer
BEFORE INSERT OR UPDATE OF status, wave_number ON public.dispatch_offers
FOR EACH ROW EXECUTE FUNCTION public.trg_fn_broadcast_dispatch_offer();

-- Only an authenticated owner of the offer can report the modal's native onShow callback.
CREATE OR REPLACE FUNCTION public.record_dispatch_offer_displayed(p_offer_id uuid, p_wave_number integer)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH displayed AS (
        UPDATE public.dispatch_offers o
        SET popup_displayed_at = clock_timestamp(), updated_at = clock_timestamp()
        WHERE o.id = p_offer_id AND o.wave_number = p_wave_number
          AND o.status = 'OFFERED' AND o.expires_at > clock_timestamp()
          AND o.popup_displayed_at IS NULL
          AND EXISTS (
              SELECT 1 FROM public.professionals p
              WHERE p.id = o.partner_id AND p.user_id = (SELECT auth.uid())
          )
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM displayed);
$$;

REVOKE ALL ON FUNCTION public.record_dispatch_offer_displayed(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_dispatch_offer_displayed(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_dispatch_next_wave(
    p_dispatch_request_id uuid, p_offer_ttl_seconds int DEFAULT 45
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_req public.dispatch_requests%ROWTYPE;
    v_wave int;
    v_radius int;
    v_ranked jsonb;
    v_total int;
    v_count int;
    v_partner_id uuid;
    v_offer_id uuid;
    v_distance int;
    v_score numeric;
    v_expires_at timestamptz;
    v_targets jsonb;
    v_code text;
BEGIN
    SELECT * INTO v_req FROM public.dispatch_requests
    WHERE id = p_dispatch_request_id FOR UPDATE;

    IF NOT FOUND OR v_req.status NOT IN ('PENDING', 'OFFERED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_ACTIVE');
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.dispatch_offers
        WHERE dispatch_request_id = v_req.id AND status = 'OFFERED' AND expires_at > clock_timestamp()
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'ACTIVE_OFFER_EXISTS', 'dispatch_request_id', v_req.id);
    END IF;

    UPDATE public.dispatch_offers
    SET status = 'EXPIRED', updated_at = now()
    WHERE dispatch_request_id = v_req.id AND status = 'OFFERED';

    v_wave := v_req.current_wave;
    v_radius := v_req.search_radius_meters;
    IF EXISTS (SELECT 1 FROM public.dispatch_offers WHERE dispatch_request_id = v_req.id) THEN
        v_wave := v_wave + 1;
    END IF;

    WHILE v_wave <= v_req.max_waves LOOP
        -- Use the same candidate snapshot for selection and the radar log.
        WITH candidates AS (
            SELECT d.*, EXISTS (
                SELECT 1 FROM public.dispatch_offers o
                WHERE o.dispatch_request_id = v_req.id AND o.partner_id = d.partner_id
            ) AS already_offered
            FROM public.rpc_diagnose_partner_candidates(
                v_req.service_id, v_req.pickup_latitude, v_req.pickup_longitude, v_radius
            ) d
        )
        SELECT count(*)::int, count(*) FILTER (WHERE is_eligible AND NOT already_offered)::int,
               coalesce(jsonb_agg(jsonb_build_object(
                   'partner_id', partner_id, 'name', c.full_name, 'status', presence_status,
                   'distance_meters', distance_meters, 'rating', p.rating,
                   'active_orders', active_orders, 'max_orders', max_orders, 'score', ranking_score,
                   'eligible', is_eligible AND NOT already_offered,
                   'reasons', CASE WHEN already_offered THEN array_append(rejection_reasons, 'ALREADY_OFFERED')
                                   ELSE rejection_reasons END
               ) ORDER BY (is_eligible AND NOT already_offered) DESC NULLS LAST,
                          ranking_score DESC NULLS LAST, distance_meters, partner_id), '[]'::jsonb)
        INTO v_total, v_count, v_ranked
        FROM candidates c JOIN public.professionals p ON p.id = c.partner_id;

        v_targets := '[]'::jsonb;
        IF v_count > 0 THEN
            v_partner_id := (v_ranked->0->>'partner_id')::uuid;
            v_distance := (v_ranked->0->>'distance_meters')::int;
            v_score := (v_ranked->0->>'score')::numeric;
            v_expires_at := clock_timestamp() + make_interval(secs => greatest(1, p_offer_ttl_seconds));
            INSERT INTO public.dispatch_offers (
                dispatch_request_id, partner_id, wave_number, status, estimated_eta_minutes,
                straight_line_distance_km, ranking_score, expires_at
            ) VALUES (
                v_req.id, v_partner_id, v_wave, 'OFFERED',
                greatest(8, least(45, round(v_distance / 1000.0 * 3 + 5)::int)),
                round(v_distance / 1000.0, 2), v_score, v_expires_at
            ) RETURNING id INTO v_offer_id;

            v_targets := jsonb_build_array(jsonb_build_object(
                'offer_id', v_offer_id, 'partner_id', v_partner_id, 'full_name', v_ranked->0->>'name',
                'distance_meters', v_distance, 'score', v_score
            ));
            v_code := 'OFFERS_DISPATCHED';
        ELSE
            v_code := CASE WHEN v_wave = v_req.max_waves THEN 'MAX_WAVES_EXHAUSTED' ELSE 'RADIUS_EXPANDED' END;
        END IF;

        INSERT INTO public.dispatch_scan_logs (
            booking_id, service_id, pickup_lat, pickup_lng, wave_number, scanned_radius_km,
            total_candidates_scanned, eligible_candidates_count, diagnostic_code, details
        ) VALUES (
            v_req.booking_id, v_req.service_id, v_req.pickup_latitude, v_req.pickup_longitude,
            v_wave, v_radius / 1000.0, v_total, v_count, v_code,
            jsonb_build_object('dispatch_request_id', v_req.id, 'candidates', v_ranked,
                'partners_offered', v_targets, 'expires_at', v_expires_at)
        );

        EXIT WHEN v_offer_id IS NOT NULL OR v_wave = v_req.max_waves;
        v_wave := v_wave + 1;
        v_radius := v_radius + 3000;
    END LOOP;

    IF v_offer_id IS NOT NULL THEN
        UPDATE public.dispatch_requests
        SET status = 'OFFERED', current_wave = v_wave, search_radius_meters = v_radius,
            expires_at = v_expires_at, updated_at = now()
        WHERE id = v_req.id;
        UPDATE public.bookings SET status = 'SEARCHING_PARTNER', updated_at = now()
        WHERE id = v_req.booking_id AND status IN ('CONFIRMED', 'DRAFT', 'PENDING_PAYMENT');
    ELSE
        v_code := 'MAX_WAVES_EXHAUSTED';
        UPDATE public.dispatch_requests
        SET status = 'EXPIRED', current_wave = least(v_wave, max_waves),
            search_radius_meters = v_radius, updated_at = now()
        WHERE id = v_req.id;
        UPDATE public.bookings SET status = 'CANCELLED_BY_SYSTEM', updated_at = now()
        WHERE id = v_req.booking_id AND status IN ('CONFIRMED', 'SEARCHING_PARTNER', 'DRAFT', 'PENDING_PAYMENT');
    END IF;

    RETURN jsonb_build_object('success', v_offer_id IS NOT NULL, 'dispatch_request_id', v_req.id,
        'wave_number', least(v_wave, v_req.max_waves), 'offers_created', CASE WHEN v_offer_id IS NULL THEN 0 ELSE 1 END,
        'partners_offered', coalesce(v_targets, '[]'::jsonb), 'expires_at', v_expires_at, 'diagnostic_code', v_code);
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_dispatch_offer(
    p_dispatch_request_id uuid, p_partner_id uuid, p_reason text DEFAULT 'DECLINED'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_req public.dispatch_requests%ROWTYPE;
BEGIN
    SELECT * INTO v_req FROM public.dispatch_requests WHERE id = p_dispatch_request_id FOR UPDATE;
    IF NOT FOUND OR v_req.status NOT IN ('PENDING', 'OFFERED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_ACTIVE');
    END IF;

    UPDATE public.dispatch_offers
    SET status = 'REJECTED', rejection_reason = p_reason, responded_at = now(), updated_at = now()
    WHERE dispatch_request_id = v_req.id AND partner_id = p_partner_id
      AND status = 'OFFERED' AND expires_at > clock_timestamp();

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'OFFER_NOT_ACTIVE');
    END IF;

    PERFORM public.rpc_dispatch_next_wave(v_req.id, v_req.timeout_seconds);
    RETURN jsonb_build_object('success', true, 'dispatch_request_id', p_dispatch_request_id, 'status', 'REJECTED');
END;
$$;

CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE INDEX IF NOT EXISTS idx_dispatch_requests_due
ON public.dispatch_requests (expires_at) WHERE status = 'OFFERED';

SELECT cron.schedule('serventica-expired-dispatch-offers', '5 seconds', $job$
    SELECT public.rpc_dispatch_next_wave(d.id, d.timeout_seconds)
    FROM public.dispatch_requests d
    WHERE d.status = 'OFFERED' AND d.expires_at <= now()
      AND EXISTS (
          SELECT 1 FROM public.dispatch_scan_logs l
          WHERE l.booking_id = d.booking_id AND l.details ? 'candidates'
      )
    ORDER BY d.expires_at
    LIMIT 100
$job$);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'dispatch_scan_logs'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.dispatch_scan_logs;
    END IF;
END;
$$;
CREATE OR REPLACE FUNCTION public.accept_dispatch_offer(p_dispatch_request_id uuid, p_partner_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_offer RECORD;
    v_dispatch RECORD;
    v_booking RECORD;
    v_active_jobs INT;
    v_capacity INT;
    v_tracking_session_id UUID;
BEGIN
    SELECT * INTO v_dispatch
    FROM public.dispatch_requests
    WHERE id = p_dispatch_request_id
    FOR UPDATE;
    IF v_dispatch IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_FOUND', 'message', 'Dispatch request does not exist.');
    END IF;
    IF v_dispatch.status = 'ACCEPTED' OR v_dispatch.assigned_partner_id IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ALREADY_ASSIGNED', 'message', 'This order has already been accepted by another partner.');
    END IF;
    IF v_dispatch.status NOT IN ('PENDING', 'OFFERED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_INACTIVE', 'message', 'This dispatch request has expired or was cancelled.');
    END IF;
    SELECT * INTO v_offer
    FROM public.dispatch_offers
    WHERE dispatch_request_id = p_dispatch_request_id
      AND partner_id = p_partner_id
    FOR UPDATE;
    IF v_offer IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'OFFER_NOT_FOUND', 'message', 'No offer was issued for this professional.');
    END IF;
    IF v_offer.status <> 'OFFERED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'OFFER_INACTIVE', 'message', 'Offer is no longer active (status: ' || v_offer.status || ').');
    END IF;
    IF v_offer.expires_at <= clock_timestamp() THEN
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
    IF v_booking.status NOT IN ('CONFIRMED', 'SEARCHING_PARTNER') THEN
        RETURN jsonb_build_object('success', false, 'error', 'BOOKING_NOT_ACCEPTING_OFFERS');
    END IF;

    -- Serialize capacity checks when this partner accepts offers for different bookings.
    PERFORM 1 FROM public.professionals WHERE id = p_partner_id FOR UPDATE;
    SELECT max_concurrent_orders INTO v_capacity
    FROM public.partner_presence_sessions
    WHERE partner_id = p_partner_id AND ended_at IS NULL
    ORDER BY last_heartbeat_at DESC NULLS LAST, created_at DESC
    LIMIT 1;

    SELECT COUNT(*) INTO v_active_jobs
    FROM public.bookings
    WHERE partner_id = p_partner_id
      AND status IN ('PARTNER_ACCEPTED', 'PARTNER_EN_ROUTE', 'PARTNER_ARRIVED', 'SERVICE_STARTED');
    IF v_active_jobs >= coalesce(v_capacity, 1) THEN
        RETURN jsonb_build_object('success', false, 'error', 'CAPACITY_EXCEEDED', 'message', 'Maximum active concurrent jobs reached.');
    END IF;
    -- Accept winning offer
    UPDATE public.dispatch_offers
    SET status = 'ACCEPTED', responded_at = NOW(), updated_at = NOW()
    WHERE id = v_offer.id;
    -- Mark competing offers superseded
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
    -- Initialize tracking session safely
    SELECT id INTO v_tracking_session_id
    FROM public.tracking_sessions
    WHERE booking_id = v_booking.id;
    IF v_tracking_session_id IS NOT NULL THEN
        UPDATE public.tracking_sessions
        SET partner_id = p_partner_id,
            status = 'WAITING_FOR_FIRST_LOCATION',
            updated_at = NOW()
        WHERE id = v_tracking_session_id;
    ELSE
        INSERT INTO public.tracking_sessions (
            booking_id, partner_id, customer_id, status, started_at
        ) VALUES (
            v_booking.id, p_partner_id, v_booking.customer_id, 'WAITING_FOR_FIRST_LOCATION', NOW()
        ) RETURNING id INTO v_tracking_session_id;
    END IF;
    RETURN jsonb_build_object(
        'success', true,
        'booking_id', v_booking.id,
        'booking_number', v_booking.booking_number,
        'status', 'PARTNER_ACCEPTED',
        'tracking_session_id', v_tracking_session_id,
        'accepted_at', NOW()
    );
END;
$function$;
