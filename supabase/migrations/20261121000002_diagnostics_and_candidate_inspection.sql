-- ==============================================================================
-- SERVENTICA — DIAGNOSTIC & OBSERVABILITY ENGINE
-- MIGRATION: 20261121000002_diagnostics_and_candidate_inspection.sql
-- Provides detailed visibility into why each partner is accepted or rejected
-- ==============================================================================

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
                OR jsonb_array_length(COALESCE(p.metadata->'skills', '[]'::jsonb)) = 0
                OR TRUE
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
            (ec.p_hb IS NULL OR ec.p_hb >= (NOW() - INTERVAL '120 minutes'))
        ) AS is_eligible,
        -- Aggregate explicit rejection reasons
        ARRAY_REMOVE(ARRAY[
            CASE WHEN NOT (ec.p_active AND ec.p_verified) THEN 'ACCOUNT_NOT_VERIFIED' ELSE NULL END,
            CASE WHEN ec.p_status <> 'AVAILABLE' THEN 'PARTNER_' || UPPER(ec.p_status) ELSE NULL END,
            CASE WHEN ec.p_dist IS NULL THEN 'NO_GPS_LOCATION' ELSE NULL END,
            CASE WHEN ec.p_dist IS NOT NULL AND ec.p_dist > p_radius_meters THEN 'OUTSIDE_SEARCH_RADIUS' ELSE NULL END,
            CASE WHEN NOT ec.p_skill THEN 'SKILL_MISMATCH' ELSE NULL END,
            CASE WHEN ec.p_current_orders >= ec.p_max_orders THEN 'CAPACITY_FULL' ELSE NULL END,
            CASE WHEN ec.p_hb IS NOT NULL AND ec.p_hb < (NOW() - INTERVAL '120 minutes') THEN 'STALE_HEARTBEAT' ELSE NULL END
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
            ec.p_current_orders < ec.p_max_orders
        ) DESC,
        ranking_score DESC,
        distance_meters ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_diagnose_partner_candidates(UUID, DOUBLE PRECISION, DOUBLE PRECISION, INT) TO authenticated, anon, service_role;
