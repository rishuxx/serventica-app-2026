-- ==============================================================================
-- SERVENTICA — DETERMINISTIC POSTGRES TRIGGERS FOR AUTOMATIC PUSH NOTIFICATIONS
-- Enqueues notification_jobs + notifications inbox rows inside the DB transaction
-- whenever bookings, dispatch_offers, or payments change.
-- ==============================================================================

-- 1. Helper: Enqueue notification inbox + job idempotently
CREATE OR REPLACE FUNCTION public.fn_enqueue_push_notification(
  p_idempotency_key TEXT,
  p_recipient_id UUID,
  p_app_type TEXT,
  p_event_type TEXT,
  p_category TEXT,
  p_priority TEXT,
  p_title TEXT,
  p_body TEXT,
  p_data JSONB DEFAULT '{}'::jsonb,
  p_expires_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS VOID AS $$
DECLARE
  v_notif_id UUID;
  v_legacy_type TEXT;
  v_payload JSONB;
BEGIN
  IF p_recipient_id IS NULL THEN
    RETURN;
  END IF;

  -- Skip if already enqueued
  IF EXISTS (SELECT 1 FROM public.notification_jobs WHERE idempotency_key = p_idempotency_key) THEN
    RETURN;
  END IF;

  v_legacy_type := CASE
    WHEN p_category IN ('booking', 'request') THEN 'BOOKING_UPDATE'
    WHEN p_category = 'payment' THEN 'PAYMENT'
    WHEN p_category = 'promotion' THEN 'PROMOTION'
    ELSE 'SERVICE_STATUS'
  END;

  v_payload := p_data || jsonb_build_object(
    'eventType', p_event_type,
    'appType', p_app_type,
    'schemaVersion', '1'
  );

  INSERT INTO public.notifications (
    user_id, app_type, type, event_type, category, priority, title, body, data, expires_at
  )
  VALUES (
    p_recipient_id, p_app_type, v_legacy_type, p_event_type, p_category, p_priority, p_title, p_body, v_payload, p_expires_at
  )
  RETURNING id INTO v_notif_id;

  v_payload := v_payload || jsonb_build_object('notificationId', v_notif_id::text);

  INSERT INTO public.notification_jobs (
    idempotency_key, notification_id, recipient_id, app_type, event_type, category, priority,
    title, body, data, status, expires_at
  )
  VALUES (
    p_idempotency_key, v_notif_id, p_recipient_id, p_app_type, p_event_type, p_category, p_priority,
    p_title, p_body, v_payload, 'PENDING', p_expires_at
  )
  ON CONFLICT (idempotency_key) DO NOTHING;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;


-- 2. Trigger on public.bookings (INSERT / UPDATE of status)
CREATE OR REPLACE FUNCTION public.fn_booking_notification_trigger()
RETURNS TRIGGER AS $$
DECLARE
  v_event TEXT;
  v_title TEXT;
  v_body TEXT;
  v_dest TEXT := 'booking-details';
  v_priority TEXT := 'high';
  v_data JSONB;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IN ('DRAFT', 'PENDING_PAYMENT') THEN
      RETURN NEW;
    END IF;
    PERFORM public.fn_enqueue_push_notification(
      'booking:' || NEW.id::text || ':BOOKING_CREATED',
      NEW.customer_id,
      'servetnica-app',
      'BOOKING_CREATED',
      'booking',
      'high',
      'Service placed (' || COALESCE(NEW.booking_number, '') || ')',
      'Your service request is confirmed. We are assigning a verified partner.',
      jsonb_build_object('bookingId', NEW.id::text, 'entityId', NEW.id::text, 'destination', 'booking-details', 'channelId', 'booking_updates')
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_data := jsonb_build_object(
      'bookingId', NEW.id::text,
      'entityId', NEW.id::text,
      'bookingNumber', COALESCE(NEW.booking_number, ''),
      'status', NEW.status,
      'channelId', 'booking_updates'
    );

    CASE NEW.status
      WHEN 'CONFIRMED' THEN
        v_event := 'BOOKING_CREATED'; v_title := 'Service placed (' || COALESCE(NEW.booking_number, '') || ')';
        v_body := 'Your service request is confirmed. We are assigning a verified partner.';
      WHEN 'SEARCHING_PARTNER' THEN
        v_event := 'BOOKING_CREATED'; v_title := 'Service placed (' || COALESCE(NEW.booking_number, '') || ')';
        v_body := 'We are finding a verified partner near you.';
      WHEN 'PARTNER_ASSIGNED' THEN
        v_event := 'PARTNER_ASSIGNED'; v_title := 'Booking confirmed';
        v_body := 'A verified service partner has been assigned to your booking.'; v_dest := 'active-tracking';
      WHEN 'PARTNER_ACCEPTED' THEN
        v_event := 'BOOKING_ACCEPTED'; v_title := 'Your booking is confirmed';
        v_body := 'Your service partner has accepted your booking.'; v_dest := 'active-tracking';
      WHEN 'PARTNER_EN_ROUTE' THEN
        v_event := 'PARTNER_EN_ROUTE'; v_title := 'Partner is on the way';
        v_body := 'Your service partner is heading to your location.'; v_dest := 'active-tracking';
      WHEN 'PARTNER_ARRIVED' THEN
        v_event := 'PARTNER_ARRIVED'; v_title := 'Partner has arrived';
        v_body := 'Your service partner is at your doorstep. Share your start OTP when ready.'; v_dest := 'active-tracking';
      WHEN 'SERVICE_STARTED' THEN
        v_event := 'SERVICE_STARTED'; v_title := 'Service started';
        v_body := 'Your service has started.'; v_dest := 'active-tracking'; v_priority := 'default';
      WHEN 'SERVICE_COMPLETED' THEN
        v_event := 'SERVICE_COMPLETED'; v_title := 'Service completed successfully';
        v_body := 'Thank you for choosing Serventica. Tap to view your summary and rate your experience.';
      WHEN 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_PARTNER', 'CANCELLED_BY_SYSTEM' THEN
        v_event := 'BOOKING_CANCELLED'; v_title := 'Booking cancelled';
        v_body := 'Your booking (' || COALESCE(NEW.booking_number, '') || ') has been cancelled.';
      WHEN 'PAYMENT_FAILED' THEN
        v_event := 'PAYMENT_FAILED'; v_title := 'Payment failed';
        v_body := 'Your payment could not be processed. Tap to retry.';
      WHEN 'REFUND_PENDING' THEN
        v_event := 'REFUND_INITIATED'; v_title := 'Refund initiated';
        v_body := 'Your refund has been initiated.'; v_priority := 'default';
      WHEN 'REFUNDED' THEN
        v_event := 'REFUND_COMPLETED'; v_title := 'Refund completed';
        v_body := 'Your refund has been credited.'; v_priority := 'default';
      ELSE
        v_event := NULL;
    END CASE;

    IF v_event IS NOT NULL THEN
      PERFORM public.fn_enqueue_push_notification(
        'booking:' || NEW.id::text || ':STATUS:' || NEW.status,
        NEW.customer_id,
        'servetnica-app',
        v_event,
        CASE WHEN v_event IN ('PAYMENT_FAILED', 'REFUND_INITIATED', 'REFUND_COMPLETED') THEN 'payment' ELSE 'booking' END,
        v_priority,
        v_title,
        v_body,
        v_data || jsonb_build_object('destination', v_dest)
      );
    END IF;

    -- Notify assigned partner on customer cancellation or direct assignment
    IF NEW.partner_id IS NOT NULL THEN
      IF NEW.status = 'CANCELLED_BY_CUSTOMER' THEN
        PERFORM public.fn_enqueue_push_notification(
          'booking:' || NEW.id::text || ':PARTNER_CANCEL_ALERT',
          NEW.partner_id,
          'serv-partner',
          'CUSTOMER_CANCELLED_BOOKING',
          'booking',
          'high',
          'Booking cancelled by customer',
          'The customer has cancelled booking ' || COALESCE(NEW.booking_number, '') || '.',
          v_data || jsonb_build_object('destination', 'partner-radar')
        );
      ELSIF NEW.status = 'PARTNER_ASSIGNED' THEN
        PERFORM public.fn_enqueue_push_notification(
          'booking:' || NEW.id::text || ':PARTNER_ASSIGNED_ALERT:' || NEW.partner_id::text,
          NEW.partner_id,
          'serv-partner',
          'BOOKING_ASSIGNED',
          'request',
          'high',
          'New booking assigned',
          'You have been assigned booking ' || COALESCE(NEW.booking_number, '') || '.',
          v_data || jsonb_build_object('destination', 'partner-active-job', 'channelId', 'service_requests_v2')
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_booking_notifications ON public.bookings;
CREATE TRIGGER trg_booking_notifications
  AFTER INSERT OR UPDATE OF status ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_booking_notification_trigger();


-- 3. Trigger on public.dispatch_offers (new incoming partner job offer)
CREATE OR REPLACE FUNCTION public.fn_dispatch_offer_notification_trigger()
RETURNS TRIGGER AS $$
DECLARE
  v_partner_user_id UUID;
  v_booking_id UUID;
BEGIN
  SELECT user_id INTO v_partner_user_id
  FROM public.professionals
  WHERE id = NEW.partner_id;

  IF v_partner_user_id IS NULL THEN
    v_partner_user_id := NEW.partner_id;
  END IF;

  SELECT booking_id INTO v_booking_id
  FROM public.dispatch_requests
  WHERE id = NEW.dispatch_request_id;

  PERFORM public.fn_enqueue_push_notification(
    'dispatch_offer:' || NEW.id::text || ':' || v_partner_user_id::text,
    v_partner_user_id,
    'serv-partner',
    'NEW_SERVICE_REQUEST',
    'request',
    'high',
    'New service request',
    'A new instant job request is available. Tap to accept before it expires.',
    jsonb_build_object(
      'offerId', NEW.id::text,
      'dispatchRequestId', NEW.dispatch_request_id::text,
      'bookingId', COALESCE(v_booking_id::text, ''),
      'entityId', NEW.id::text,
      'destination', 'partner-radar',
      'channelId', 'service_requests_v2'
    ),
    NOW() + INTERVAL '45 seconds'
  );

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_dispatch_offer_notifications ON public.dispatch_offers;
CREATE TRIGGER trg_dispatch_offer_notifications
  AFTER INSERT ON public.dispatch_offers
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_dispatch_offer_notification_trigger();

-- 4. Allow authenticated customers to trigger create_instant_dispatch_wave
GRANT EXECUTE ON FUNCTION public.create_instant_dispatch_wave(UUID, UUID, NUMERIC, NUMERIC, INT, INT) TO authenticated;
