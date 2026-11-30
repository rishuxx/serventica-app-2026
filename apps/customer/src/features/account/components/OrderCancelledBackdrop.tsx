import React, { useEffect, useRef } from 'react';
import {
  StyleSheet,
  View,
  Text,
  Animated,
  Dimensions,
  Platform,
  StatusBar,
} from 'react-native';
import Svg, {
  Defs,
  LinearGradient as SvgLinearGradient,
  RadialGradient as SvgRadialGradient,
  Stop,
  Rect,
} from 'react-native-svg';
import { XCircle, ShieldAlert, Users, AlertTriangle } from 'lucide-react-native';
import { Fonts } from '../../../../../../packages/design-system/src';
import { ServenticaBrandLogo } from './ServenticaBrandLogo';
import { SNAP_EXPANDED, SNAP_MID, SNAP_MINIMIZED } from './ExpandableOrderBottomSheet';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

interface OrderCancelledBackdropProps {
  height: number;
  reason?: string;
  panY?: Animated.Value;
}

/**
 * Format raw machine / backend cancellation codes into clear, polite customer-facing messages
 */
export function formatCancellationDetails(rawReason?: string): {
  isNoPartner: boolean;
  title: string;
  subtitle: string;
  badgeLabel: string;
} {
  const norm = (rawReason || '').trim().toUpperCase();

  if (
    norm.includes('NO_PARTNER') ||
    norm.includes('EXHAUSTED') ||
    norm.includes('BUSY') ||
    norm.includes('NO SPECIALIST')
  ) {
    return {
      isNoPartner: true,
      title: 'No Partner Available Right Now',
      subtitle: 'All service specialists are currently busy or offline in your area.',
      badgeLabel: 'All Specialists Busy',
    };
  }

  if (norm.includes('CUSTOMER') || norm.includes('MISTAKE') || norm.includes('PLANS')) {
    return {
      isNoPartner: false,
      title: 'Order Cancelled',
      subtitle: rawReason || 'Cancelled upon customer request',
      badgeLabel: 'Cancelled by You',
    };
  }

  if (norm.includes('INVALID') || norm.includes('ADDRESS')) {
    return {
      isNoPartner: false,
      title: 'Order Cancelled',
      subtitle: 'Unable to proceed due to address or service availability issue.',
      badgeLabel: 'Invalid Order Details',
    };
  }

  if (norm.includes('TIMEOUT') || norm.includes('EXPIRED')) {
    return {
      isNoPartner: true,
      title: 'Request Timed Out',
      subtitle: 'No specialist could accept in time. You can search again anytime.',
      badgeLabel: 'Dispatch Timed Out',
    };
  }

  // Generic fallback: if raw reason contains underscores (like TECHNICAL_ERROR), format nicely
  const friendlyText = rawReason
    ? rawReason.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
    : 'Cancelled upon customer request';

  return {
    isNoPartner: false,
    title: 'Order Cancelled',
    subtitle: friendlyText,
    badgeLabel: friendlyText,
  };
}

export const OrderCancelledBackdrop: React.FC<OrderCancelledBackdropProps> = ({
  height,
  reason = 'Cancelled upon customer request',
  panY,
}) => {
  const topInset = Platform.OS === 'android' ? (StatusBar.currentHeight || 24) : 44;
  const availableHeight = Math.max(220, SNAP_MID - topInset);

  const scaleAnim = useRef(new Animated.Value(0.85)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  // Parallax motion when the bottom sheet moves across snap states
  const defaultPanY = useRef(new Animated.Value(SNAP_MID)).current;
  const activePanY = panY || defaultPanY;

  const contentTranslateY = activePanY.interpolate({
    inputRange: [SNAP_EXPANDED, SNAP_MID, SNAP_MINIMIZED],
    outputRange: [-60, 0, 30],
    extrapolate: 'clamp',
  });

  const contentOpacity = activePanY.interpolate({
    inputRange: [SNAP_EXPANDED, SNAP_EXPANDED + 140, SNAP_MID, SNAP_MINIMIZED],
    outputRange: [0.05, 0.65, 1, 1],
    extrapolate: 'clamp',
  });

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 6,
        tension: 50,
        useNativeDriver: false,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 350,
        useNativeDriver: false,
      }),
    ]).start();
  }, [scaleAnim, opacityAnim]);

  const { isNoPartner, title, subtitle, badgeLabel } = formatCancellationDetails(reason);

  return (
    <View style={[styles.container, { height, backgroundColor: isNoPartner ? '#D97706' : '#B7282E' }]}>
      {/* RICH MULTI-STOP RADIAL & LINEAR GRADIENT BLEND (FERALUI) */}
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          {isNoPartner ? (
            /* Warm Amber / Golden Gradient when No Partner is Available */
            <SvgLinearGradient id="cancelledLinearGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="5%" stopColor="#F59E0B" stopOpacity="1" />
              <Stop offset="25%" stopColor="#EA8C00" stopOpacity="1" />
              <Stop offset="50%" stopColor="#D97706" stopOpacity="1" />
              <Stop offset="75%" stopColor="#B45309" stopOpacity="1" />
              <Stop offset="100%" stopColor="#92400E" stopOpacity="1" />
            </SvgLinearGradient>
          ) : (
            /* Red Gradient for Explicit Customer / System Cancellations */
            <SvgLinearGradient id="cancelledLinearGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="6.6%" stopColor="#EB6101" stopOpacity="1" />
              <Stop offset="15.8%" stopColor="#E75B23" stopOpacity="1" />
              <Stop offset="28.5%" stopColor="#E1552E" stopOpacity="1" />
              <Stop offset="46.0%" stopColor="#C93C2F" stopOpacity="1" />
              <Stop offset="63.6%" stopColor="#B7282E" stopOpacity="1" />
              <Stop offset="83.0%" stopColor="#CA1835" stopOpacity="1" />
              <Stop offset="97.5%" stopColor="#D7003A" stopOpacity="1" />
            </SvgLinearGradient>
          )}

          {/* Radial specular highlight at top left (12% 8%) */}
          <SvgRadialGradient
            id="cancelledRadialGlow"
            cx="12%"
            cy="8%"
            rx="90%"
            ry="70%"
            fx="12%"
            fy="8%"
          >
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
            <Stop offset="60%" stopColor="#FFFFFF" stopOpacity="0" />
          </SvgRadialGradient>
        </Defs>

        <Rect x="0" y="0" width="100%" height="100%" fill="url(#cancelledLinearGrad)" />
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#cancelledRadialGlow)" />
      </Svg>

      {/* SERVENTICA LOGO AT TOP WITH SAFE CONTENT AREA */}
      <View style={[styles.topBrandHeader, { top: topInset + 6 }]}>
        <ServenticaBrandLogo size="md" />
      </View>

      {/* DYNAMIC PARALLAX CANCELLED CONTENT: Centered above bottom sheet */}
      <Animated.View
        style={[
          styles.contentWrapper,
          {
            top: topInset + 30,
            height: availableHeight - 30,
            transform: [{ translateY: contentTranslateY }, { scale: scaleAnim }],
            opacity: Animated.multiply(opacityAnim, contentOpacity),
          },
        ]}
      >
        {/* Soft Glass Icon Badge */}
        <View style={styles.iconBadge}>
          <View style={styles.iconInnerCircle}>
            {isNoPartner ? (
              <Users size={34} color="#FFFFFF" strokeWidth={2.2} />
            ) : (
              <XCircle size={36} color="#FFFFFF" strokeWidth={2.2} />
            )}
          </View>
        </View>

        {/* L-Sized Heading in pure Lexend-Bold */}
        <Text style={styles.cancelledTitle}>{title}</Text>

        {/* Reason pill mentioning the cancellation reason */}
        <View style={styles.reasonPill}>
          {isNoPartner ? (
            <AlertTriangle size={14} color="#FEF3C7" strokeWidth={2.2} />
          ) : (
            <ShieldAlert size={14} color="#FFE4E6" strokeWidth={2.2} />
          )}
          <Text style={styles.reasonText} numberOfLines={2}>
            {badgeLabel}
          </Text>
        </View>

        {/* Subtitle helper description */}
        <Text style={styles.subtitleText} numberOfLines={2}>
          {subtitle}
        </Text>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    backgroundColor: '#B7282E',
  },
  topBrandHeader: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 30,
  },
  contentWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  iconBadge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(255, 255, 255, 0.20)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.40)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 6,
  },
  iconInnerCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelledTitle: {
    fontSize: 26,
    fontFamily: Fonts.Bold,
    color: '#FFFFFF',
    letterSpacing: -0.4,
    textAlign: 'center',
    textShadowColor: 'rgba(0, 0, 0, 0.25)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  reasonPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    marginTop: 10,
    gap: 7,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    maxWidth: SCREEN_WIDTH - 48,
  },
  reasonText: {
    fontSize: 13,
    fontFamily: Fonts.Medium,
    color: '#FFFFFF',
    letterSpacing: -0.1,
    textAlign: 'center',
  },
  subtitleText: {
    fontSize: 13,
    fontFamily: Fonts.Medium,
    color: 'rgba(255, 255, 255, 0.92)',
    letterSpacing: -0.1,
    textAlign: 'center',
    marginTop: 10,
    maxWidth: SCREEN_WIDTH - 64,
    lineHeight: 18,
  },
});

export default OrderCancelledBackdrop;
