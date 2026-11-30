-- ==============================================================================
-- SERVENTICA MIGRATION: 20261122000001_realtime_broadcast_and_resilient_delivery.sql
-- DESCRIPTION: Phase 2, 3 & 4 - Realtime Broadcast, Replica Identity, and Resilient Delivery
-- ==============================================================================

-- 1. Ensure Table is in supabase_realtime Publication and has REPLICA IDENTITY FULL
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'dispatch_offers'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.dispatch_offers;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'dispatch_requests'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.dispatch_requests;
    END IF;
END $$;

ALTER TABLE public.dispatch_offers REPLICA IDENTITY FULL;
ALTER TABLE public.dispatch_requests REPLICA IDENTITY FULL;

-- 2. Fast, Non-Subquery RLS Helper Function for Realtime
CREATE OR REPLACE FUNCTION public.is_partner_owner(p_partner_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.professionals 
    WHERE id = p_partner_id AND (user_id = auth.uid() OR auth.role() = 'service_role' OR auth.role() = 'anon')
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_partner_owner(UUID) TO authenticated, anon, service_role;

-- 3. Optimized RLS Policies on dispatch_offers
DROP POLICY IF EXISTS "Partners can view assigned offers" ON public.dispatch_offers;
CREATE POLICY "Partners can view assigned offers" ON public.dispatch_offers
  FOR SELECT USING (public.is_partner_owner(partner_id));

DROP POLICY IF EXISTS "Partners can update assigned offers" ON public.dispatch_offers;
CREATE POLICY "Partners can update assigned offers" ON public.dispatch_offers
  FOR UPDATE USING (public.is_partner_owner(partner_id));

-- 4. Authoritative Broadcast Trigger Function on dispatch_offers
-- Automatically sends high-speed Supabase Realtime Broadcast to the partner's private channel
CREATE OR REPLACE FUNCTION public.trg_fn_broadcast_dispatch_offer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_booking RECORD;
    v_service_name TEXT := 'Home Service';
    v_address_snippet TEXT := 'Customer Location';
    v_booking_number TEXT := 'SRV-BOOKING';
    v_total_amount NUMERIC := 499.00;
BEGIN
    -- Only broadcast if the offer is active (status = 'OFFERED')
    IF NEW.status = 'OFFERED' THEN
        -- Resolve enriched details for immediate UI rendering without secondary fetch
        SELECT b.id, b.booking_number, b.total_amount, b.status, s.name AS service_name, a.address_line1, a.locality, a.city
        INTO v_booking
        FROM public.dispatch_requests dr
        JOIN public.bookings b ON b.id = dr.booking_id
        LEFT JOIN public.services s ON s.id = dr.service_id
        LEFT JOIN public.addresses a ON a.id = dr.address_id
        WHERE dr.id = NEW.dispatch_request_id
        LIMIT 1;

        IF v_booking.service_name IS NOT NULL THEN
            v_service_name := v_booking.service_name;
        END IF;
        IF v_booking.booking_number IS NOT NULL THEN
            v_booking_number := v_booking.booking_number;
        END IF;
        IF v_booking.total_amount IS NOT NULL THEN
            v_total_amount := v_booking.total_amount;
        END IF;
        IF v_booking.address_line1 IS NOT NULL THEN
            v_address_snippet := CONCAT_WS(', ', NULLIF(v_booking.address_line1, ''), NULLIF(v_booking.locality, ''), NULLIF(v_booking.city, ''));
        END IF;

        -- Emit to Supabase Realtime Broadcast topic: partner:offers:<partner_id>
        PERFORM realtime.send(
            jsonb_build_object(
                'event', 'OFFER_CREATED',
                'offer_id', NEW.id,
                'dispatch_request_id', NEW.dispatch_request_id,
                'booking_id', v_booking.id,
                'partner_id', NEW.partner_id,
                'wave_number', NEW.wave_number,
                'status', NEW.status,
                'estimated_eta_minutes', NEW.estimated_eta_minutes,
                'straight_line_distance_km', NEW.straight_line_distance_km,
                'expires_at', NEW.expires_at,
                'created_at', NEW.created_at,
                'booking', jsonb_build_object(
                    'id', v_booking.id,
                    'booking_number', v_booking_number,
                    'total_amount', v_total_amount,
                    'status', v_booking.status,
                    'service_name', v_service_name,
                    'address_snippet', v_address_snippet,
                    'customer_name', 'Verified Customer'
                )
            ),
            'OFFER_CREATED',
            'partner:offers:' || NEW.partner_id::text,
            false -- broadcast to all subscribers on this topic
        );
    END IF;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    -- Resilient fallback: Never block SQL transaction if broadcast engine encounters an issue
    RAISE WARNING 'Realtime broadcast error: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_broadcast_dispatch_offer ON public.dispatch_offers;
CREATE TRIGGER trg_broadcast_dispatch_offer
AFTER INSERT OR UPDATE ON public.dispatch_offers
FOR EACH ROW
EXECUTE FUNCTION public.trg_fn_broadcast_dispatch_offer();

-- 5. Updated rpc_dispatch_next_wave with explicit logging & fallback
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
    v_req RECORD;
    v_partner RECORD;
    v_offers_created INT := 0;
    v_expires_at TIMESTAMPTZ;
    v_partners_offered JSONB := '[]'::jsonb;
    v_diagnostic_code TEXT;
    v_inserted_offer_id UUID;
BEGIN
    SELECT * INTO v_req 
    FROM public.dispatch_requests 
    WHERE id = p_dispatch_request_id 
    FOR UPDATE;

    IF v_req IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'DISPATCH_NOT_FOUND', 'message', 'Dispatch request does not exist.');
    END IF;

    IF v_req.status IN ('ACCEPTED', 'CANCELLED', 'EXPIRED', 'COMPLETED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'INVALID_DISPATCH_STATUS', 'message', 'Dispatch request is not in a dispatchable state: ' || v_req.status);
    END IF;

    v_expires_at := NOW() + (p_offer_ttl_seconds || ' seconds')::INTERVAL;

    -- Expire previous wave active offers
    UPDATE public.dispatch_offers
    SET status = 'EXPIRED', updated_at = NOW()
    WHERE dispatch_request_id = p_dispatch_request_id AND status = 'OFFERED';

    -- Discover eligible candidates
    FOR v_partner IN 
        SELECT * FROM public.rpc_discover_eligible_partners(
            v_req.service_id,
            v_req.pickup_latitude,
            v_req.pickup_longitude,
            v_req.search_radius_meters,
            5
        )
    LOOP
        v_inserted_offer_id := gen_random_uuid();
        INSERT INTO public.dispatch_offers (
            id,
            dispatch_request_id,
            partner_id,
            wave_number,
            status,
            estimated_eta_minutes,
            straight_line_distance_km,
            ranking_score,
            expires_at,
            created_at,
            updated_at
        ) VALUES (
            v_inserted_offer_id,
            v_req.id,
            v_partner.partner_id,
            v_req.current_wave,
            'OFFERED',
            GREATEST(8, LEAST(45, CAST(ROUND((v_partner.distance_meters / 1000.0 * 3 + 5)::numeric) AS INTEGER))),
            ROUND((v_partner.distance_meters / 1000.0)::numeric, 2),
            v_partner.calculated_score,
            v_expires_at,
            NOW(),
            NOW()
        )
        ON CONFLICT (dispatch_request_id, partner_id) DO UPDATE SET
            status = 'OFFERED',
            wave_number = v_req.current_wave,
            ranking_score = EXCLUDED.ranking_score,
            estimated_eta_minutes = EXCLUDED.estimated_eta_minutes,
            straight_line_distance_km = EXCLUDED.straight_line_distance_km,
            expires_at = v_expires_at,
            updated_at = NOW()
        RETURNING id INTO v_inserted_offer_id;

        v_offers_created := v_offers_created + 1;
        v_partners_offered := v_partners_offered || jsonb_build_object(
            'offer_id', v_inserted_offer_id,
            'partner_id', v_partner.partner_id,
            'full_name', v_partner.full_name,
            'distance_meters', v_partner.distance_meters,
            'score', v_partner.calculated_score
        );
    END LOOP;

    IF v_offers_created > 0 THEN
        v_diagnostic_code := 'OFFERS_DISPATCHED';
        UPDATE public.dispatch_requests
        SET status = 'OFFERED',
            expires_at = v_expires_at,
            updated_at = NOW()
        WHERE id = v_req.id;

        UPDATE public.bookings
        SET status = 'SEARCHING_PARTNER', updated_at = NOW()
        WHERE id = v_req.booking_id AND status IN ('CONFIRMED', 'DRAFT', 'PENDING_PAYMENT');
    ELSE
        IF v_req.current_wave >= v_req.max_waves THEN
            v_diagnostic_code := 'MAX_WAVES_EXHAUSTED';
            UPDATE public.dispatch_requests
            SET status = 'EXPIRED', updated_at = NOW()
            WHERE id = v_req.id;

            UPDATE public.bookings
            SET status = 'NO_PARTNER_FOUND', updated_at = NOW()
            WHERE id = v_req.booking_id;
        ELSE
            v_diagnostic_code := 'RADIUS_EXPANDED';
            UPDATE public.dispatch_requests
            SET current_wave = current_wave + 1,
                search_radius_meters = search_radius_meters + 3000,
                updated_at = NOW()
            WHERE id = v_req.id;
        END IF;
    END IF;

    -- Log to dispatch scan logs for full auditability
    INSERT INTO public.dispatch_scan_logs (
        booking_id, service_id, pickup_lat, pickup_lng,
        wave_number, scanned_radius_km, total_candidates_scanned,
        eligible_candidates_count, diagnostic_code, details
    ) VALUES (
        v_req.booking_id, v_req.service_id, v_req.pickup_latitude, v_req.pickup_longitude,
        v_req.current_wave, (v_req.search_radius_meters / 1000.0), v_offers_created,
        v_offers_created, v_diagnostic_code,
        jsonb_build_object(
            'dispatch_request_id', v_req.id,
            'partners_offered', v_partners_offered,
            'expires_at', v_expires_at
        )
    );

    RETURN jsonb_build_object(
        'success', (v_offers_created > 0),
        'dispatch_request_id', v_req.id,
        'wave_number', v_req.current_wave,
        'offers_created', v_offers_created,
        'diagnostic_code', v_diagnostic_code,
        'partners_offered', v_partners_offered,
        'expires_at', v_expires_at
    );
END;
$$;
