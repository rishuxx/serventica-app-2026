/**
 * SERVENTICA DISPATCH CONSOLE — Configuration
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://gzaihyhglxelrahoopju.supabase.co';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_zyuPCOht_hTBN4G3y9Kn0A_U1vxhyzA';

const DEFAULTS = {
  // Test customer & partners
  TEST_CUSTOMER_ID: '419096ed-3758-4894-b1c5-0827b1a84d1a',
  PRIMARY_PARTNER_ID: 'b9a8d0d3-6a2f-449a-a1c0-8966467faf1a', // Kushi
  SECONDARY_PARTNER_ID: 'a1000000-0000-0000-0000-000000000001', // Rajesh Kumar
  
  // Test Service
  SERVICE_ID: 'e1000000-0000-0001-0001-000000000001', // AC General Service
  SERVICE_SLUG: 'ac-general-service',
  SERVICE_NAME: 'AC General Service',
  SERVICE_PRICE: 499.00,

  // Test Location (Dehradun Clock Tower / Rajpur Road)
  TEST_LAT: 30.352946,
  TEST_LNG: 77.938793,
  TEST_ADDRESS: 'Clock Tower, Rajpur Road, Dehradun',

  // Radii in meters
  INITIAL_RADIUS_METERS: 5000,
  MAX_RADIUS_METERS: 25000,
  OFFER_TTL_SECONDS: 45
};

module.exports = {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  DEFAULTS
};
