-- ==============================================================================
-- SERVENTICA DISPATCH CONSOLE — True Partner Presence Overview RPC
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.rpc_get_professionals_presence_overview()
RETURNS TABLE (
    id UUID,
    full_name TEXT,
    phone TEXT,
    rating NUMERIC,
    is_active BOOLEAN,
    is_verified BOOLEAN,
    status TEXT,
    duty_status TEXT,
    current_active_orders INT,
    max_concurrent_orders INT,
    current_latitude NUMERIC,
    current_longitude NUMERIC,
    last_heartbeat_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN QUERY
    SELECT 
        p.id,
        p.full_name::TEXT,
        p.phone::TEXT,
        COALESCE(p.rating, 4.8::NUMERIC),
        COALESCE(p.is_active, FALSE),
        COALESCE(p.is_verified, FALSE),
        COALESCE(s.status, 'OFFLINE')::TEXT,
        COALESCE(s.duty_status, 'OFFLINE')::TEXT,
        COALESCE(s.current_active_orders, 0)::INT,
        COALESCE(s.max_concurrent_orders, 1)::INT,
        s.current_latitude::NUMERIC,
        s.current_longitude::NUMERIC,
        s.last_heartbeat_at
    FROM public.professionals p
    LEFT JOIN LATERAL (
        SELECT 
            sess.status,
            sess.duty_status,
            sess.current_active_orders,
            sess.max_concurrent_orders,
            sess.current_latitude,
            sess.current_longitude,
            sess.last_heartbeat_at
        FROM public.partner_presence_sessions sess
        WHERE sess.partner_id = p.id AND sess.ended_at IS NULL
        ORDER BY sess.last_heartbeat_at DESC NULLS LAST, sess.created_at DESC
        LIMIT 1
    ) s ON TRUE
    ORDER BY p.full_name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_professionals_presence_overview() TO authenticated, anon;
