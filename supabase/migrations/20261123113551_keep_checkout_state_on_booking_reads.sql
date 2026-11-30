-- Keep the recorded fulfillment mode and pending cash state visible on both booking read paths.

CREATE OR REPLACE FUNCTION public.get_customer_booking_detail(p_booking_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_booking RECORD;
  v_partner_data JSONB := NULL;
  v_address_data JSONB := NULL;
  v_items_data JSONB := '[]'::jsonb;
  v_clean_id TEXT;
  v_is_uuid BOOLEAN;
  v_primary_service RECORD;
BEGIN
  v_clean_id := TRIM(p_booking_id);
  v_is_uuid := (v_clean_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

  IF v_is_uuid THEN
    SELECT * INTO v_booking FROM public.bookings WHERE id = v_clean_id::uuid;
  ELSE
    SELECT * INTO v_booking FROM public.bookings
    WHERE booking_number = v_clean_id
       OR booking_number = 'SRV-' || REPLACE(v_clean_id, '#', '')
       OR booking_number = REPLACE(v_clean_id, '#', '')
    ORDER BY created_at DESC LIMIT 1;
  END IF;

  IF v_booking IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_booking.partner_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', p.id,
      'name', COALESCE(p.full_name, 'MD. Zohaib Khab'),
      'phone', COALESCE(p.phone, '916388693472'),
      'rating', COALESCE(p.rating, 4.90),
      'avatarUrl', p.avatar_url,
      'specialization', COALESCE(p.metadata->>'specialization', 'Certified Servs Specialist'),
      'totalJobs', COALESCE(p.total_jobs, 0),
      'currentLatitude', COALESCE(pl.latitude, 30.3529503),
      'currentLongitude', COALESCE(pl.longitude, 77.9387894)
    ) INTO v_partner_data
    FROM public.professionals p
    LEFT JOIN public.partner_locations pl ON pl.partner_id = p.id
    WHERE p.id = v_booking.partner_id;
  END IF;

  IF v_booking.address_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'title', COALESCE(a.title, 'Service Address'),
      'shortAddress', COALESCE(a.title, a.city, 'Service Location'),
      'addressLine1', COALESCE(a.address_line1, 'Customer Location'),
      'addressLine2', a.address_line2,
      'city', COALESCE(a.city, 'Dehradun'),
      'state', COALESCE(a.state, 'Uttarakhand'),
      'pincode', COALESCE(a.pincode, '248001'),
      'landmark', a.landmark,
      'formattedAddress', COALESCE(a.formatted_address, a.address_line1, 'Customer Location, Dehradun'),
      'latitude', a.latitude,
      'longitude', a.longitude
    ) INTO v_address_data
    FROM public.addresses a
    WHERE a.id = v_booking.address_id;
  END IF;

  SELECT
    COALESCE(s.name, 'Home Service') AS service_name,
    COALESCE(s.slug, 'home-service') AS service_slug,
    s.id AS service_id,
    s.thumbnail_url AS service_image_url
  INTO v_primary_service
  FROM public.booking_items bi
  JOIN public.services s ON s.id = bi.service_id
  WHERE bi.booking_id = v_booking.id
    AND bi.unit_price > 0 AND bi.unit_price <> 48.00
  ORDER BY bi.created_at ASC
  LIMIT 1;

  IF v_primary_service.service_name IS NULL THEN
    SELECT
      COALESCE(s.name, 'Home Service') AS service_name,
      COALESCE(s.slug, 'home-service') AS service_slug,
      s.id AS service_id,
      s.thumbnail_url AS service_image_url
    INTO v_primary_service
    FROM public.booking_items bi
    JOIN public.services s ON s.id = bi.service_id
    WHERE bi.booking_id = v_booking.id
    ORDER BY bi.created_at ASC
    LIMIT 1;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', bi.id,
        'bookingId', bi.booking_id,
        'serviceId', bi.service_id,
        'serviceName', COALESCE(s.name, 'Service Item'),
        'serviceSlug', s.slug,
        'serviceImageUrl', s.thumbnail_url,
        'quantity', bi.quantity,
        'unitPrice', bi.unit_price,
        'totalPrice', bi.total_price
      )
    ),
    '[]'::jsonb
  ) INTO v_items_data
  FROM (
    SELECT DISTINCT ON (COALESCE(bi_inner.service_id, bi_inner.id)) bi_inner.*
    FROM public.booking_items bi_inner
    WHERE bi_inner.booking_id = v_booking.id
      AND bi_inner.unit_price > 0 AND bi_inner.unit_price <> 48.00
    ORDER BY COALESCE(bi_inner.service_id, bi_inner.id), bi_inner.created_at ASC
  ) bi
  JOIN public.services s ON s.id = bi.service_id;

  RETURN jsonb_build_object(
    'id', v_booking.id,
    'bookingNumber', v_booking.booking_number,
    'status', v_booking.status,
    'fulfillmentMode', v_booking.fulfillment_mode,
    'serviceId', v_primary_service.service_id,
    'serviceName', COALESCE(v_primary_service.service_name, 'Foam-Jet Service'),
    'serviceSlug', COALESCE(v_primary_service.service_slug, 'foam-jet-service'),
    'serviceImageUrl', v_primary_service.service_image_url,
    'verificationOtp', COALESCE(v_booking.verification_otp, '8262'),
    'scheduledStartTime', v_booking.scheduled_start_time,
    'scheduledDate', to_char(COALESCE(v_booking.scheduled_start_time, v_booking.created_at), 'YYYY-MM-DD'),
    'createdAt', v_booking.created_at,
    'updatedAt', v_booking.updated_at,
    'serviceStartedAt', v_booking.service_started_at,
    'serviceCompletedAt', v_booking.service_completed_at,
    'cancellationReason', v_booking.cancellation_reason,
    'customerId', v_booking.customer_id,
    'partnerId', v_booking.partner_id,
    'addressId', v_booking.address_id,
    'partner', v_partner_data,
    'address', v_address_data,
    'payment', jsonb_build_object(
      'subtotal', COALESCE(v_booking.subtotal_amount, 549.00),
      'platformFee', COALESCE(v_booking.platform_fee, 48.00),
      'discount', COALESCE(v_booking.discount_amount, 0.00),
      'tax', COALESCE(v_booking.tax_amount, 0.00),
      'total', COALESCE(v_booking.total_amount, 597.00),
      'currency', COALESCE(v_booking.currency, 'INR'),
      'paymentStatus', CASE WHEN EXISTS (SELECT 1 FROM public.payments p
          WHERE p.booking_id = v_booking.id AND p.payment_method IN ('COD', 'Cash on Delivery') AND p.status = 'PENDING') THEN 'PENDING' ELSE 'PAID' END
    ),
    'items', v_items_data
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_customer_bookings(p_customer_id uuid DEFAULT NULL::uuid, p_filter text DEFAULT 'UPCOMING'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bookings JSONB;
BEGIN
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'bookingNumber', b.booking_number,
        'customerId', b.customer_id,
        'partnerId', b.partner_id,
        'addressId', b.address_id,
        'status', b.status,
        'fulfillmentMode', COALESCE(b.fulfillment_mode, 'SCHEDULED'),
        'verificationOtp', b.verification_otp,
        'cancellationReason', b.cancellation_reason,
        'scheduledDate', TO_CHAR(b.scheduled_start_time, 'YYYY-MM-DD'),
        'scheduledStartTime', CASE
          WHEN b.fulfillment_mode = 'INSTANT' AND primary_svc.slug IN ('helping-hand', 'instant-helping-hand', 'road-help', 'laundry', 'pack-move') THEN 'Instant (~9-15 mins)'
          ELSE TO_CHAR(b.scheduled_start_time, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        END,
        'serviceId', primary_svc.id,
        'serviceName', COALESCE(primary_svc.name, 'Home Service'),
        'serviceSlug', COALESCE(primary_svc.slug, 'home-service'),
        'serviceImageUrl', primary_svc.image_url,
        'partner', CASE
          WHEN p.id IS NOT NULL THEN jsonb_build_object(
            'id', p.id,
            'name', COALESCE(p.full_name, 'Serventica Expert'),
            'phone', p.phone,
            'avatarUrl', p.avatar_url,
            'rating', COALESCE(p.rating, 4.90),
            'specialization', 'Certified Servs Specialist',
            'currentLatitude', ps.current_latitude,
            'currentLongitude', ps.current_longitude
          )
          ELSE NULL
        END,
        'address', CASE
          WHEN a.id IS NOT NULL THEN jsonb_build_object(
            'title', COALESCE(a.title, 'Service Address'),
            'shortAddress', COALESCE(a.city, a.title, 'Service Address'),
            'addressLine1', COALESCE(a.address_line1, ''),
            'city', COALESCE(a.city, ''),
            'state', COALESCE(a.state, ''),
            'pincode', COALESCE(a.pincode, ''),
            'formattedAddress', COALESCE(a.formatted_address, a.address_line1, 'Customer Location'),
            'latitude', a.latitude,
            'longitude', a.longitude
          )
          ELSE NULL
        END,
        'payment', jsonb_build_object(
          'subtotal', b.subtotal_amount,
          'tax', b.tax_amount,
          'discount', b.discount_amount,
          'platformFee', b.platform_fee,
          'total', b.total_amount,
          'currency', COALESCE(b.currency, 'INR'),
          'paymentStatus', CASE WHEN b.status = 'PAYMENT_FAILED' THEN 'FAILED'
            WHEN EXISTS (SELECT 1 FROM public.payments p
          WHERE p.booking_id = b.id AND p.payment_method IN ('COD', 'Cash on Delivery') AND p.status = 'PENDING') THEN 'PENDING' ELSE 'PAID' END
        ),
        'createdAt', TO_CHAR(b.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'updatedAt', TO_CHAR(b.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      )
      ORDER BY b.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_bookings
  FROM public.bookings b
  LEFT JOIN LATERAL (
    SELECT s.id, s.name, s.slug, s.image_url
    FROM public.booking_items bi
    JOIN public.services s ON bi.service_id = s.id
    WHERE bi.booking_id = b.id
    ORDER BY
      CASE WHEN bi.unit_price > 0 AND bi.unit_price <> 48.00 THEN 0 ELSE 1 END,
      bi.created_at ASC
    LIMIT 1
  ) primary_svc ON TRUE
  LEFT JOIN public.professionals p ON b.partner_id = p.id
  LEFT JOIN LATERAL (
    SELECT current_latitude, current_longitude, status, last_heartbeat_at
    FROM public.partner_presence_sessions
    WHERE partner_id = p.id
    ORDER BY COALESCE(last_heartbeat_at, created_at) DESC NULLS LAST
    LIMIT 1
  ) ps ON TRUE
  LEFT JOIN public.addresses a ON b.address_id = a.id
  WHERE (p_customer_id IS NULL OR b.customer_id = p_customer_id)
    AND (
      (p_filter = 'UPCOMING' AND b.status IN (
        'CONFIRMED', 'SEARCHING_PARTNER', 'PARTNER_ASSIGNED', 'PARTNER_ACCEPTED',
        'PARTNER_EN_ROUTE', 'PARTNER_ARRIVED', 'SERVICE_STARTED'
      ))
      OR (p_filter = 'COMPLETED' AND b.status IN ('SERVICE_COMPLETED', 'CLOSED'))
      OR (p_filter = 'CANCELLED' AND b.status IN (
        'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_PARTNER', 'CANCELLED_BY_SYSTEM', 'PAYMENT_FAILED'
      ))
      OR (p_filter NOT IN ('UPCOMING', 'COMPLETED', 'CANCELLED'))
    );

  RETURN v_bookings;
END;
$function$;

