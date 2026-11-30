/**
 * SERVENTICA DISPATCH CONSOLE — Database Layer
 * Direct interface to Supabase PostgreSQL, RPC functions, and table stores.
 */

const { createClient } = require('@supabase/supabase-js');
const { SUPABASE_URL, SUPABASE_ANON_KEY } = require('./config');

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const db = {
  client: supabase,

  /**
   * Test database connectivity
   */
  async checkConnection() {
    const start = Date.now();
    try {
      const { data, error } = await supabase.from('services').select('id, name').limit(1);
      if (error) throw error;
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, error: err.message, latencyMs: Date.now() - start };
    }
  },

  /**
   * Fetch all registered professionals with their latest presence session
   */
  async getProfessionalsOverview() {
    const { data, error } = await supabase.rpc('rpc_get_professionals_presence_overview');

    if (error) {
      // Fallback if RPC fails
      const { data: pros, error: proError } = await supabase
        .from('professionals')
        .select('id, full_name, phone, rating, is_active, is_verified')
        .order('full_name', { ascending: true });
      if (proError) throw proError;
      return (pros || []).map(p => ({
        id: p.id,
        name: p.full_name,
        phone: p.phone,
        rating: p.rating || 4.8,
        isVerified: p.is_active && p.is_verified,
        status: 'OFFLINE',
        dutyStatus: 'OFFLINE',
        activeOrders: 0,
        maxOrders: 1,
        lat: null,
        lng: null,
        lastHeartbeat: null
      }));
    }

    return (data || []).map(p => ({
      id: p.id,
      name: p.full_name,
      phone: p.phone,
      rating: p.rating || 4.8,
      isVerified: p.is_active && p.is_verified,
      status: p.status || 'OFFLINE',
      dutyStatus: p.duty_status || 'OFFLINE',
      activeOrders: p.current_active_orders || 0,
      maxOrders: p.max_concurrent_orders || 1,
      lat: p.current_latitude,
      lng: p.current_longitude,
      lastHeartbeat: p.last_heartbeat_at
    }));
  },

  /**
   * Run the Diagnostic RPC to evaluate ALL partners and get explicit rejection reasons
   */
  async diagnoseCandidates(serviceId, lat, lng, radiusMeters) {
    const { data, error } = await supabase.rpc('rpc_diagnose_partner_candidates', {
      p_service_id: serviceId,
      p_customer_lat: lat,
      p_customer_lng: lng,
      p_radius_meters: radiusMeters
    });

    if (error) throw error;
    return data || [];
  },

  /**
   * Run the production Geospatial Search Engine
   */
  async discoverEligiblePartners(serviceId, lat, lng, radiusMeters, limit = 5) {
    const { data, error } = await supabase.rpc('rpc_discover_eligible_partners', {
      p_service_id: serviceId,
      p_customer_lat: lat,
      p_customer_lng: lng,
      p_radius_meters: radiusMeters,
      p_limit: limit
    });

    if (error) throw error;
    return data || [];
  },

  /**
   * Create an order and dispatch wave using the master endpoint
   */
  async placeOrderAndDispatch(params) {
    const { data, error } = await supabase.rpc('place_instant_order_and_dispatch', {
      p_customer_id: params.customerId,
      p_service_id_or_slug: params.serviceSlug,
      p_service_name: params.serviceName,
      p_pickup_lat: params.lat,
      p_pickup_lng: params.lng,
      p_address_text: params.address,
      p_total_amount: params.amount,
      p_payment_method: 'ONLINE'
    });

    if (error) throw error;
    return data;
  },

  /**
   * Execute the next dispatch wave
   */
  async dispatchNextWave(dispatchRequestId, ttlSeconds = 45) {
    const { data, error } = await supabase.rpc('rpc_dispatch_next_wave', {
      p_dispatch_request_id: dispatchRequestId,
      p_offer_ttl_seconds: ttlSeconds
    });

    if (error) throw error;
    return data;
  },

  /**
   * Fetch active live offers for a specific partner
   */
  async getPartnerLiveOffers(partnerId) {
    const { data, error } = await supabase.rpc('get_partner_live_offers', {
      p_partner_id: partnerId
    });

    if (error) throw error;
    return data || [];
  },

  /**
   * Atomically accept an offer
   */
  async acceptOffer(dispatchRequestId, partnerId) {
    const { data, error } = await supabase.rpc('accept_dispatch_offer', {
      p_dispatch_request_id: dispatchRequestId,
      p_partner_id: partnerId
    });

    if (error) throw error;
    return data;
  },

  /**
   * Reject an offer
   */
  async rejectOffer(dispatchRequestId, partnerId, reason = 'DECLINED_BY_PARTNER') {
    const { data, error } = await supabase.rpc('reject_dispatch_offer', {
      p_dispatch_request_id: dispatchRequestId,
      p_partner_id: partnerId,
      p_reason: reason
    });

    if (error) throw error;
    return data;
  },

  /**
   * Cancel an order atomically (by customer, partner, or system)
   */
  async cancelBooking(bookingId, reason = 'Customer changed mind', cancelledBy = 'CUSTOMER') {
    const { data, error } = await supabase.rpc('cancel_booking_order', {
      p_booking_id: bookingId,
      p_reason: reason,
      p_cancelled_by: cancelledBy
    });

    if (error) throw error;
    return data;
  },

  /**
   * Set partner duty status & GPS coordinates
   */
  async setPartnerDutyStatus(partnerId, status, lat, lng, accuracy = 10) {
    const { data, error } = await supabase.rpc('rpc_set_partner_duty_status', {
      p_partner_id: partnerId,
      p_status: status,
      p_latitude: lat,
      p_longitude: lng,
      p_accuracy: accuracy
    });

    if (error) throw error;
    return data;
  },

  /**
   * Reset test partner presence, complete lingering test bookings, and restore to AVAILABLE
   */
  async cleanupTestPartner(partnerId, lat, lng) {
    const { data, error } = await supabase.rpc('rpc_cleanup_test_partner', {
      p_partner_id: partnerId,
      p_lat: lat,
      p_lng: lng
    });

    if (error) throw error;
    return data;
  },

  /**
   * Transition job status
   */
  async transitionJobStatus(bookingId, partnerId, nextStatus) {
    const { data, error } = await supabase.rpc('transition_partner_job_status', {
      p_booking_id: bookingId,
      p_partner_id: partnerId,
      p_next_status: nextStatus
    });

    if (error) throw error;
    return data;
  },

  /**
   * Verify doorstep start OTP
   */
  async verifyDoorstepOtp(bookingId, partnerId, otp) {
    const { data, error } = await supabase.rpc('verify_booking_start_otp', {
      p_booking_id: bookingId,
      p_partner_id: partnerId,
      p_otp: otp
    });

    if (error) throw error;
    return data;
  },

  /**
   * Fetch recent dispatch scan logs for observability
   */
  async getRecentScanLogs(limit = 10) {
    const { data, error } = await supabase
      .from('dispatch_scan_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return data || [];
  }
};

module.exports = db;
