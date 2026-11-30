-- ==============================================================================
-- SERVENTICA DISPATCH CONSOLE — Test Environment Cleanup & Reset Helper
-- ==============================================================================

-- 1. Ensure dispatch_offers status check constraint permits SUPERSEDED
ALTER TABLE public.dispatch_offers DROP CONSTRAINT IF EXISTS dispatch_offers_status_check;
ALTER TABLE public.dispatch_offers ADD CONSTRAINT dispatch_offers_status_check 
CHECK (status IN ('OFFERED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'SUPERSEDED'));

-- 2. Update accept_dispatch_offer to mark competing offers CANCELLED and handle tracking session safely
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
    v_offer RECORD;
    v_dispatch RECORD;
    v_booking RECORD;
    v_active_jobs INT;
    v_tracking_session_id UUID;
BEGIN
    SELECT * INTO v_dispatch
    FROM public.dispatch_requests
    WHERE id = p_dispatch_request_id
    FOR UPDATE;

    IF v_dispatch IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_FOUND', 'message', 'Dispatch request does not exist.');
    END IF;

    IF v_dispatch.status = 'ACCEPTED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'ALREADY_ASSIGNED', 'message', 'This order has already been accepted by another partner.');
    END IF;

    IF v_dispatch.status IN ('EXPIRED', 'CANCELLED') THEN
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

    -- Mark competing offers CANCELLED
    UPDATE public.dispatch_offers
    SET status = 'CANCELLED', updated_at = NOW()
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
$$;

-- 3. Cleanup test partner helper
CREATE OR REPLACE FUNCTION public.rpc_cleanup_test_partner(
    p_partner_id UUID,
    p_lat NUMERIC DEFAULT 30.352946,
    p_lng NUMERIC DEFAULT 77.938793
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_closed_count INT := 0;
    v_session_id UUID;
    v_geom GEOGRAPHY;
BEGIN
    -- 1. Complete any lingering in-progress test bookings for this partner
    UPDATE public.bookings
    SET status = 'SERVICE_COMPLETED',
        service_completed_at = NOW(),
        updated_at = NOW()
    WHERE partner_id = p_partner_id
      AND status IN ('PARTNER_ACCEPTED', 'PARTNER_EN_ROUTE', 'PARTNER_ARRIVED', 'SERVICE_STARTED');
    GET DIAGNOSTICS v_closed_count = ROW_COUNT;

    -- 2. Clean up any open dispatch offers for this partner
    UPDATE public.dispatch_offers
    SET status = 'EXPIRED',
        updated_at = NOW()
    WHERE partner_id = p_partner_id
      AND status = 'OFFERED';

    -- 3. Reset partner presence session to AVAILABLE, 0 active orders, and fresh coordinates
    v_geom := ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography;

    SELECT id INTO v_session_id
    FROM public.partner_presence_sessions
    WHERE partner_id = p_partner_id AND ended_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_session_id IS NOT NULL THEN
        UPDATE public.partner_presence_sessions
        SET duty_status = 'AVAILABLE',
            status = 'AVAILABLE',
            current_active_orders = 0,
            max_concurrent_orders = 1,
            current_latitude = p_lat,
            current_longitude = p_lng,
            location = v_geom,
            last_heartbeat_at = NOW(),
            updated_at = NOW()
        WHERE id = v_session_id;
    ELSE
        INSERT INTO public.partner_presence_sessions (
            partner_id, status, duty_status, current_active_orders,
            max_concurrent_orders, current_latitude, current_longitude,
            location, last_heartbeat_at, started_at
        ) VALUES (
            p_partner_id, 'AVAILABLE', 'AVAILABLE', 0,
            1, p_lat, p_lng, v_geom, NOW(), NOW()
        ) RETURNING id INTO v_session_id;
    END IF;

    -- 4. Record fresh location history
    IF p_lat IS NOT NULL AND p_lng IS NOT NULL THEN
        INSERT INTO public.partner_locations (
            partner_id, session_id, latitude, longitude, location, accuracy_meters, recorded_at
        ) VALUES (
            p_partner_id, v_session_id, p_lat, p_lng, v_geom, 10, NOW()
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'partner_id', p_partner_id,
        'closed_bookings', v_closed_count,
        'duty_status', 'AVAILABLE',
        'active_orders', 0,
        'session_id', v_session_id
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.accept_dispatch_offer(UUID, UUID) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cleanup_test_partner(UUID, NUMERIC, NUMERIC) TO authenticated, anon;
