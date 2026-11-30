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
            COALESCE(
                EXISTS (
                    SELECT 1 FROM public.professional_service_skills pss
                    WHERE pss.professional_id = p.id AND pss.service_id = p_service_id AND pss.is_active = TRUE
                )
                OR p.metadata->'skills' ? p_service_id::text
                OR (v_service_slug IS NOT NULL AND p.metadata->'skills' ? v_service_slug)
                OR (v_service_name IS NOT NULL AND p.metadata->'skills' ? v_service_name)
                , false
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
        IF EXISTS (
            SELECT 1 FROM public.bookings
            WHERE id = v_req.booking_id AND status IN ('CONFIRMED', 'SEARCHING_PARTNER', 'DRAFT', 'PENDING_PAYMENT')
        ) THEN
            PERFORM public.cancel_booking_order(v_req.booking_id, 'NO_PARTNER_FOUND', 'SYSTEM');
        END IF;
        UPDATE public.dispatch_requests
        SET status = 'EXPIRED', current_wave = least(v_wave, max_waves),
            search_radius_meters = v_radius, updated_at = now()
        WHERE id = v_req.id;
    END IF;

    RETURN jsonb_build_object('success', v_offer_id IS NOT NULL, 'dispatch_request_id', v_req.id,
        'wave_number', least(v_wave, v_req.max_waves), 'offers_created', CASE WHEN v_offer_id IS NULL THEN 0 ELSE 1 END,
        'partners_offered', coalesce(v_targets, '[]'::jsonb), 'expires_at', v_expires_at, 'diagnostic_code', v_code);
END;
$$;
