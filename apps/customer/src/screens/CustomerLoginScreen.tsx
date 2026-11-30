import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Pressable,
  Dimensions,
  Image,
  StatusBar,
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Linking,
  Animated,
  PanResponder,
  Keyboard,
  LayoutChangeEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ServenticaTokens } from '../../../../packages/design-system/src';
import { PhoneNormalizer } from '../../../../packages/utils/src';

const topLogoImage = require('../assets/images/TopLogo.png');

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// 3 Core Service Hero Slides (Instant Dishwashing, Moving & Packing, Wash It Up)
const CAMPAIGN_SLIDES = [
  {
    id: 'washitup',
    image: require('../../../../src/assets/images/LoginPageImages/washitup.webp'),
    alt: 'Daily Chores or Deep Cleaning by Serventica',
  },
  {
    id: 'moverPacker',
    image: require('../../../../src/assets/images/LoginPageImages/moverPacker.webp'),
    alt: 'Packaging or Shifting? Do with Instant',
  },
  {
    id: 'dishes',
    image: require('../../../../src/assets/images/LoginPageImages/dishes.webp'),
    alt: 'Dishes and Kitchen Cleaning by Serventica',
  },
];

// Crisp 4-Color Google Vector
const GoogleLogoSvg: React.FC<{ size?: number }> = ({ size = 20 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
    />
    <Path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.26v3.15C3.25 21.37 7.33 24 12 24z"
    />
    <Path
      fill="#FBBC05"
      d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.26C.46 8.16 0 9.97 0 12s.46 3.84 1.26 5.42l4.02-3.15z"
    />
    <Path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.25 2.63 1.26 6.58l4.02 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
    />
  </Svg>
);

// Crisp Monochrome GitHub Vector
const GithubLogoSvg: React.FC<{ size?: number }> = ({ size = 20 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path
      fill="#181717"
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
    />
  </Svg>
);

interface CustomerLoginScreenProps {
  onGetOtp: (phone: string) => Promise<void>;
  onGoogleLogin?: () => Promise<void>;
  onGithubLogin?: () => Promise<void>;
  onExploreGuest?: () => void;
  onOpenTerms?: () => void;
  onOpenPrivacy?: () => void;
  isLoading?: boolean;
  errorMessage?: string | null;
  onClearError?: () => void;
}

export const CustomerLoginScreen: React.FC<CustomerLoginScreenProps> = ({
  onGetOtp,
  onGoogleLogin,
  onGithubLogin,
  onExploreGuest,
  onOpenTerms,
  onOpenPrivacy,
  isLoading = false,
  errorMessage = null,
  onClearError,
}) => {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);

  const flatListRef = useRef<FlatList>(null);
  const autoScrollTimer = useRef<NodeJS.Timeout | null>(null);

  const cleanDigits = phoneNumber.replace(/[^0-9]/g, '');
  const isValidPhone = cleanDigits.length === 10;

  // Sheet shrink/expand behavior
  const PEEK_HEIGHT = 65;
  const translateY = useRef(new Animated.Value(0)).current;
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [cardHeight, setCardHeight] = useState(0);

  const collapseSheet = useCallback(() => {
    Keyboard.dismiss();
    setIsCollapsed(true);
    const targetY = cardHeight > 0 ? cardHeight - PEEK_HEIGHT : 340;
    Animated.spring(translateY, {
      toValue: targetY,
      useNativeDriver: true,
      tension: 65,
      friction: 11,
    }).start();
  }, [cardHeight, translateY]);

  const expandSheet = useCallback(() => {
    setIsCollapsed(false);
    Animated.spring(translateY, {
      toValue: 0,
      useNativeDriver: true,
      tension: 65,
      friction: 11,
    }).start();
  }, [translateY]);

  const toggleSheet = useCallback(() => {
    if (isCollapsed) {
      expandSheet();
    } else {
      collapseSheet();
    }
  }, [isCollapsed, expandSheet, collapseSheet]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) => Math.abs(gestureState.dy) > 5,
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 25) {
          collapseSheet();
        } else if (gestureState.dy < -25) {
          expandSheet();
        } else {
          toggleSheet();
        }
      },
    })
  ).current;

  const handleCardLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const h = event.nativeEvent.layout.height;
      if (h > 0) {
        setCardHeight(h);
        if (isCollapsed) {
          translateY.setValue(h - PEEK_HEIGHT);
        }
      }
    },
    [isCollapsed, translateY]
  );

  // Background carousel auto-scroll
  useEffect(() => {
    autoScrollTimer.current = setInterval(() => {
      setActiveSlideIndex((prevIndex) => {
        const nextIndex = (prevIndex + 1) % CAMPAIGN_SLIDES.length;
        flatListRef.current?.scrollToIndex({
          index: nextIndex,
          animated: true,
        });
        return nextIndex;
      });
    }, 5000);

    return () => {
      if (autoScrollTimer.current) clearInterval(autoScrollTimer.current);
    };
  }, []);

  const handleScrollEnd = useCallback((event: any) => {
    const offsetX = event?.nativeEvent?.contentOffset?.x || 0;
    const index = Math.round(offsetX / SCREEN_WIDTH);
    if (index >= 0 && index < CAMPAIGN_SLIDES.length) {
      setActiveSlideIndex(index);
    }
  }, []);

  const handlePhoneChange = (text: string) => {
    setLocalError(null);
    onClearError?.();
    const cleaned = text.replace(/[^0-9]/g, '');
    if (cleaned.length <= 10) {
      setPhoneNumber(cleaned);
    }
  };

  const handlePressOtp = () => {
    console.log('[CustomerLoginScreen] Get OTP tapped. Raw input:', phoneNumber, 'isLoading:', isLoading);
    if (isLoading) return;

    const validation = PhoneNormalizer.normalize(phoneNumber);
    if (!validation.isValid) {
      const err = validation.error || 'Please enter a valid 10-digit mobile number.';
      setLocalError(err);
      return;
    }

    setLocalError(null);
    onGetOtp(phoneNumber);
  };

  const displayedError = localError || errorMessage;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      {/* 1. Background Carousel */}
      <View style={styles.carouselContainer}>
        <FlatList
          ref={flatListRef}
          data={CAMPAIGN_SLIDES}
          keyExtractor={(item) => item.id}
          horizontal
          pagingEnabled
          snapToInterval={SCREEN_WIDTH}
          snapToAlignment="center"
          decelerationRate="fast"
          showsHorizontalScrollIndicator={false}
          bounces={false}
          onMomentumScrollEnd={handleScrollEnd}
          initialNumToRender={2}
          maxToRenderPerBatch={2}
          windowSize={2}
          getItemLayout={(_, index) => ({
            length: SCREEN_WIDTH,
            offset: SCREEN_WIDTH * index,
            index,
          })}
          renderItem={({ item }) => (
            <Pressable
              style={styles.slideWrapper}
              onPress={collapseSheet}
            >
              <Image source={item.image} style={styles.slideImage} resizeMode="cover" />
            </Pressable>
          )}
          style={StyleSheet.absoluteFill}
        />
      </View>

      {/* Top Header: Logo & Skip */}
      <SafeAreaView style={styles.topSafeArea} edges={['top', 'left', 'right']} pointerEvents="box-none">
        <View style={styles.topBar}>
          <Image source={topLogoImage} style={styles.brandLogoImage} resizeMode="contain" />
          {onExploreGuest && (
            <TouchableOpacity
              style={styles.skipButton}
              activeOpacity={0.7}
              onPress={onExploreGuest}
              disabled={isLoading}
            >
              <Text style={styles.skipButtonText}>Skip</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Carousel Indicators */}
        <View style={styles.paginationRow} pointerEvents="none">
          {CAMPAIGN_SLIDES.map((slide, idx) => (
            <View
              key={slide.id}
              style={[
                styles.dot,
                activeSlideIndex === idx ? styles.activeDot : styles.inactiveDot,
              ]}
            />
          ))}
        </View>
      </SafeAreaView>

      {/* 2. Clean, Solid & Reliable Bottom Card */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.sheetWrapper}
        pointerEvents="box-none"
      >
        <Animated.View
          style={[
            styles.card,
            {
              transform: [{ translateY }],
            },
          ]}
          onLayout={handleCardLayout}
        >
          {/* Handle bar with drag & tap */}
          <View style={styles.handleContainer} {...panResponder.panHandlers}>
            <View style={styles.dragHandle} />
          </View>

          {/* Header Row (Title & Subtitle) */}
          <TouchableOpacity
            activeOpacity={isCollapsed ? 0.8 : 1}
            onPress={isCollapsed ? expandSheet : undefined}
            style={styles.headerRow}
          >
            <View style={styles.headerTextGroup}>
              <Text style={styles.cardTitle}>Get Started</Text>
              <Text style={styles.cardSubtitle}>
                Enter your phone number to receive an OTP
              </Text>
            </View>
          </TouchableOpacity>

          {/* Phone Input Box */}
          <View
            style={[
              styles.inputContainer,
              isFocused && styles.inputFocused,
              displayedError ? styles.inputError : null,
            ]}
          >
            <View style={styles.countryBadge}>
              <Text style={styles.flagEmoji}>🇮🇳</Text>
              <Text style={styles.countryCode}>+91</Text>
              <View style={styles.countryDivider} />
            </View>

            <TextInput
              style={styles.phoneInput}
              placeholder="Enter your phone number"
              placeholderTextColor="#94A3B8"
              keyboardType="number-pad"
              maxLength={10}
              value={phoneNumber}
              onChangeText={handlePhoneChange}
              onFocus={() => setIsFocused(true)}
              onBlur={() => setIsFocused(false)}
              editable={!isLoading}
            />
          </View>

          {/* Error Message */}
          {displayedError ? (
            <Text style={styles.errorText}>{displayedError}</Text>
          ) : null}

          {/* Primary "Get OTP" Button */}
          <TouchableOpacity
            style={[
              styles.getOtpButton,
              (!isValidPhone || isLoading) && styles.getOtpButtonDisabled,
            ]}
            onPress={handlePressOtp}
            disabled={!isValidPhone || isLoading}
            activeOpacity={0.85}
          >
            {isLoading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <View style={styles.buttonContentRow}>
                <Text style={styles.getOtpButtonText}>Get OTP</Text>
                <Text style={styles.getOtpArrow}>→</Text>
              </View>
            )}
          </TouchableOpacity>

          {/* "OR" Divider */}
          <View style={styles.orRow}>
            <View style={styles.orLine} />
            <Text style={styles.orText}>OR</Text>
            <View style={styles.orLine} />
          </View>

          {/* Social Auth Buttons (Google & GitHub) */}
          <View style={styles.socialRow}>
            <TouchableOpacity
              style={styles.socialBtn}
              activeOpacity={0.8}
              onPress={onGoogleLogin}
              disabled={isLoading}
            >
              <GoogleLogoSvg size={20} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.socialBtn}
              activeOpacity={0.8}
              onPress={onGithubLogin}
              disabled={isLoading}
            >
              <GithubLogoSvg size={20} />
            </TouchableOpacity>
          </View>

          {/* Legal Disclaimer */}
          <Text style={styles.legalNotice}>
            By continuing, you agree to our{' '}
            <Text style={styles.legalLink} onPress={onOpenTerms}>
              Terms of Service
            </Text>{' '}
            and{' '}
            <Text style={styles.legalLink} onPress={onOpenPrivacy}>
              Privacy Policy
            </Text>
          </Text>

          {/* Full-card tap overlay when collapsed to immediately expand */}
          {isCollapsed && (
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={expandSheet}
              style={StyleSheet.absoluteFill}
            />
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  carouselContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  slideWrapper: {
    width: SCREEN_WIDTH,
    height: '100%',
  },
  slideImage: {
    width: '100%',
    height: '100%',
  },
  topSafeArea: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  brandLogoImage: {
    height: 38,
    width: 140,
  },
  skipButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
  },
  skipButtonText: {
    fontFamily: ServenticaTokens.fonts.SemiBold,
    fontSize: 14,
    color: '#FFFFFF',
  },
  paginationRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
    gap: 6,
  },
  dot: {
    height: 4,
    borderRadius: 2,
  },
  activeDot: {
    width: 20,
    backgroundColor: '#FFFFFF',
  },
  inactiveDot: {
    width: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  sheetWrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 8,
  },
  dragHandle: {
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
  },
  handleContainer: {
    paddingTop: 4,
    paddingBottom: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRow: {
    marginBottom: 4,
  },
  headerTextGroup: {
    width: '100%',
  },
  cardTitle: {
    fontFamily: ServenticaTokens.fonts.Bold,
    fontSize: 22,
    color: '#0F172A',
    marginBottom: 4,
  },
  cardSubtitle: {
    fontFamily: ServenticaTokens.fonts.Regular,
    fontSize: 13,
    color: '#64748B',
    marginBottom: 20,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    height: 54,
    paddingHorizontal: 12,
  },
  inputFocused: {
    borderColor: '#7C3AED',
    backgroundColor: '#FFFFFF',
  },
  inputError: {
    borderColor: '#EF4444',
    backgroundColor: '#FEF2F2',
  },
  countryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 8,
  },
  flagEmoji: {
    fontSize: 18,
    marginRight: 6,
  },
  countryCode: {
    fontFamily: ServenticaTokens.fonts.Bold,
    fontSize: 15,
    color: '#0F172A',
  },
  countryDivider: {
    width: 1,
    height: 20,
    backgroundColor: '#CBD5E1',
    marginLeft: 10,
  },
  phoneInput: {
    flex: 1,
    fontFamily: ServenticaTokens.fonts.SemiBold,
    fontSize: 15,
    color: '#0F172A',
    paddingLeft: 10,
    height: '100%',
  },
  errorText: {
    fontFamily: ServenticaTokens.fonts.Medium,
    fontSize: 12,
    color: '#EF4444',
    marginTop: 6,
    marginLeft: 4,
  },
  getOtpButton: {
    backgroundColor: '#7C3AED', // Premium Serventica Violet Purple
    borderRadius: 14,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
    shadowColor: '#7C3AED',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  getOtpButtonDisabled: {
    backgroundColor: '#C4B5FD',
    shadowOpacity: 0,
    elevation: 0,
  },
  buttonContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  getOtpButtonText: {
    fontFamily: ServenticaTokens.fonts.Bold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  getOtpArrow: {
    fontFamily: ServenticaTokens.fonts.Bold,
    fontSize: 16,
    color: '#FFFFFF',
  },
  orRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 18,
    gap: 12,
  },
  orLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#E2E8F0',
  },
  orText: {
    fontFamily: ServenticaTokens.fonts.SemiBold,
    fontSize: 11,
    color: '#94A3B8',
    letterSpacing: 1,
  },
  socialRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 16,
    marginBottom: 18,
  },
  socialBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  legalNotice: {
    fontFamily: ServenticaTokens.fonts.Regular,
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 16,
  },
  legalLink: {
    fontFamily: ServenticaTokens.fonts.SemiBold,
    color: '#D97706',
  },
});
