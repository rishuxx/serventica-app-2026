-- ==============================================================================
-- SERVENTICA — AUTHORITATIVE ORDER HISTORY CLEANUP RPC
-- Resolves Foreign Key RESTRICT constraints and RLS blocks when customers or
-- testers reset order history or delete individual bookings.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.rpc_clear_customer_orders(
  p_customer_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_target_customer_id UUID;
  v_booking_ids UUID[];
  v_deleted_count INTEGER := 0;
BEGIN
  -- 1. Determine target customer:
  -- If not supplied or matches guest fallback, target current auth user or fallback test user
  v_target_customer_id := COALESCE(
    p_customer_id,
    auth.uid(),
    '419096ed-3758-4894-b1c5-0827b1a84d1a'::UUID
  );

  -- Collect all matching booking IDs for this customer AND the fallback test customer
  SELECT ARRAY_AGG(id) INTO v_booking_ids
  FROM public.bookings
  WHERE customer_id = v_target_customer_id
     OR customer_id = '419096ed-3758-4894-b1c5-0827b1a84d1a'::UUID;

  IF v_booking_ids IS NULL OR ARRAY_LENGTH(v_booking_ids, 1) = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'deleted_count', 0,
      'message', 'No bookings found to delete'
    );
  END IF;

  v_deleted_count := ARRAY_LENGTH(v_booking_ids, 1);

  -- 2. Clean child tables with RESTRICT / CASCADE constraints to avoid FK violation
  -- Invoices & financial ledgers
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'invoices') THEN
    DELETE FROM public.invoices WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'platform_ledger_entries') THEN
    DELETE FROM public.platform_ledger_entries WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'partner_payout_schedules') THEN
    DELETE FROM public.partner_payout_schedules WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'escrow_records') THEN
    DELETE FROM public.escrow_records WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payment_transactions') THEN
    DELETE FROM public.payment_transactions WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payments') THEN
    DELETE FROM public.payments WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'tracking_sessions') THEN
    DELETE FROM public.tracking_sessions WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'dispatch_attempts') THEN
    DELETE FROM public.dispatch_attempts WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'dispatch_requests') THEN
    DELETE FROM public.dispatch_requests WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'booking_items') THEN
    DELETE FROM public.booking_items WHERE booking_id = ANY(v_booking_ids);
  END IF;

  -- 3. Delete the bookings themselves
  DELETE FROM public.bookings WHERE id = ANY(v_booking_ids);

  RETURN jsonb_build_object(
    'success', true,
    'deleted_count', v_deleted_count,
    'message', 'All order history successfully cleared'
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object(
    'success', false,
    'error', SQLERRM,
    'message', 'Database error clearing order history'
  );
END;
$$;

-- Individual booking deletion RPC
CREATE OR REPLACE FUNCTION public.rpc_delete_single_booking(
  p_booking_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uuid UUID;
  v_booking_ids UUID[];
BEGIN
  -- Match UUID or booking_number
  IF p_booking_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_uuid := p_booking_id::UUID;
    SELECT ARRAY_AGG(id) INTO v_booking_ids FROM public.bookings WHERE id = v_uuid;
  ELSE
    SELECT ARRAY_AGG(id) INTO v_booking_ids FROM public.bookings WHERE booking_number = p_booking_id;
  END IF;

  IF v_booking_ids IS NULL OR ARRAY_LENGTH(v_booking_ids, 1) = 0 THEN
    RETURN jsonb_build_object('success', true, 'deleted_count', 0);
  END IF;

  -- Clean child records
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'invoices') THEN
    DELETE FROM public.invoices WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'platform_ledger_entries') THEN
    DELETE FROM public.platform_ledger_entries WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'partner_payout_schedules') THEN
    DELETE FROM public.partner_payout_schedules WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'escrow_records') THEN
    DELETE FROM public.escrow_records WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payment_transactions') THEN
    DELETE FROM public.payment_transactions WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payments') THEN
    DELETE FROM public.payments WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'tracking_sessions') THEN
    DELETE FROM public.tracking_sessions WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'dispatch_attempts') THEN
    DELETE FROM public.dispatch_attempts WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'dispatch_requests') THEN
    DELETE FROM public.dispatch_requests WHERE booking_id = ANY(v_booking_ids);
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'booking_items') THEN
    DELETE FROM public.booking_items WHERE booking_id = ANY(v_booking_ids);
  END IF;

  DELETE FROM public.bookings WHERE id = ANY(v_booking_ids);

  RETURN jsonb_build_object('success', true, 'deleted_count', 1);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_clear_customer_orders(UUID) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_delete_single_booking(TEXT) TO authenticated, anon, service_role;
