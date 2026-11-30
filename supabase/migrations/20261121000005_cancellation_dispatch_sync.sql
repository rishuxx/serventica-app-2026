-- ==============================================================================
-- SERVENTICA DISPATCH CONSOLE — Synchronize Cancellation with Dispatch Engine
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.cancel_booking_order(
  p_booking_id UUID,
  p_reason TEXT,
  p_cancelled_by TEXT DEFAULT 'CUSTOMER'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_new_status TEXT;
  v_payment public.payments%ROWTYPE;
  v_refund_id UUID;
  v_assigned_partner_id UUID;
  v_active_jobs INT;
BEGIN
  -- 1. Lock and fetch booking row
  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'BOOKING_NOT_FOUND', 'message', 'Booking not found');
  END IF;

  -- 2. State & Collision Guard
  IF v_booking.status IN ('SERVICE_STARTED', 'SERVICE_COMPLETED', 'CLOSED') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'CANNOT_CANCEL_ACTIVE_SERVICE',
      'message', 'Cannot cancel a service that has already started or completed.'
    );
  END IF;

  IF v_booking.status LIKE 'CANCELLED%' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'ALREADY_CANCELLED',
      'message', 'This booking is already cancelled.'
    );
  END IF;

  v_new_status := CASE 
    WHEN p_cancelled_by = 'PARTNER' THEN 'CANCELLED_BY_PARTNER'
    WHEN p_cancelled_by = 'SYSTEM' THEN 'CANCELLED_BY_SYSTEM'
    ELSE 'CANCELLED_BY_CUSTOMER'
  END;

  v_assigned_partner_id := v_booking.partner_id;

  -- 3. Update booking status
  UPDATE public.bookings
  SET 
    status = v_new_status,
    cancellation_reason = p_reason,
    cancelled_at = NOW(),
    refund_status = CASE 
      WHEN EXISTS (SELECT 1 FROM public.payments WHERE booking_id = p_booking_id AND status = 'CAPTURED') 
      THEN 'REFUND_INITIATED' 
      ELSE 'NOT_APPLICABLE' 
    END,
    updated_at = NOW()
  WHERE id = p_booking_id;

  -- 4. Cancel active partner booking offers
  UPDATE public.partner_booking_offers
  SET status = 'CANCELLED', responded_at = NOW()
  WHERE booking_id = p_booking_id AND status = 'OFFERED';

  -- 5. Cancel active dispatch requests and open offers
  UPDATE public.dispatch_requests
  SET status = 'CANCELLED', updated_at = NOW()
  WHERE booking_id = p_booking_id AND status NOT IN ('COMPLETED', 'CANCELLED');

  UPDATE public.dispatch_offers
  SET status = 'CANCELLED', updated_at = NOW()
  WHERE dispatch_request_id IN (SELECT id FROM public.dispatch_requests WHERE booking_id = p_booking_id)
    AND status = 'OFFERED';

  -- 6. Cancel tracking session if exists
  UPDATE public.tracking_sessions
  SET status = 'CANCELLED', ended_at = NOW(), updated_at = NOW()
  WHERE booking_id = p_booking_id;

  -- 7. If partner was already assigned, release their active order capacity
  IF v_assigned_partner_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_active_jobs
    FROM public.bookings
    WHERE partner_id = v_assigned_partner_id 
      AND id <> p_booking_id
      AND status IN ('PARTNER_ACCEPTED', 'PARTNER_EN_ROUTE', 'PARTNER_ARRIVED', 'SERVICE_STARTED');

    UPDATE public.partner_presence_sessions
    SET current_active_orders = v_active_jobs,
        duty_status = CASE 
            WHEN v_active_jobs < max_concurrent_orders AND status <> 'OFFLINE' THEN 'AVAILABLE'
            ELSE duty_status 
        END,
        status = CASE 
            WHEN v_active_jobs < max_concurrent_orders AND status <> 'OFFLINE' THEN 'AVAILABLE'
            ELSE status 
        END,
        updated_at = NOW()
    WHERE partner_id = v_assigned_partner_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'booking_id', p_booking_id,
    'status', v_new_status,
    'reason', p_reason,
    'cancelled_by', p_cancelled_by,
    'cancelled_at', NOW()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.cancel_booking_order(UUID, TEXT, TEXT) TO authenticated, anon;
