import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Pressable,
  AppState,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft } from 'lucide-react-native';
import { ServenticaTokens } from '../../../../packages/design-system/src';

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 60;

interface CustomerOtpScreenProps {
  phoneNumber: string;
  onVerifyOtp: (otp: string) => Promise<void>;
  onResendOtp: () => Promise<void>;
  onBackToPhone: () => void;
  isLoading?: boolean;
  errorMessage?: string | null;
}

export const CustomerOtpScreen: React.FC<CustomerOtpScreenProps> = ({
  phoneNumber,
  onVerifyOtp,
  onResendOtp,
  onBackToPhone,
  isLoading = false,
  errorMessage = null,
}) => {
  const [otpCode, setOtpCode] = useState('');
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
  const inputRef = useRef<TextInput>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const endTimeRef = useRef<number>(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);

  const syncCooldown = () => {
    const remaining = Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000));
    setCooldown(remaining);
    if (remaining <= 0 && timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const startCooldown = () => {
    endTimeRef.current = Date.now() + RESEND_COOLDOWN_SECONDS * 1000;
    setCooldown(RESEND_COOLDOWN_SECONDS);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(syncCooldown, 1000);
  };

  const cleanDigits = phoneNumber.replace(/\D/g, '');
  const tenDigits = cleanDigits.length > 10 ? cleanDigits.slice(-10) : cleanDigits;
  const formattedPhone = `+91 ${tenDigits}`;

  const isValidOtp = otpCode.length === OTP_LENGTH;

  // Countdown timer for Resend (wall-clock based so it stays accurate across app switches)
  useEffect(() => {
    startCooldown();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncCooldown();
      }
    });

    return () => {
      appStateSub.remove();
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [phoneNumber]);

  // Focus input automatically on mount
  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 200);
    return () => clearTimeout(timer);
  }, []);

  const handleOtpChange = (val: string) => {
    const cleaned = val.replace(/\D/g, '');
    if (cleaned.length <= OTP_LENGTH) {
      setOtpCode(cleaned);
      // Auto-trigger when 6 digits are typed
      if (cleaned.length === OTP_LENGTH && !isLoading) {
        onVerifyOtp(cleaned);
      }
    }
  };

  const handleResend = () => {
    if (cooldown === 0 && !isLoading) {
      setOtpCode('');
      startCooldown();
      onResendOtp();
    }
  };

  const renderBoxes = () => {
    const digits = otpCode.split('');
    const boxes = [];

    for (let i = 0; i < OTP_LENGTH; i++) {
      const digit = digits[i] || '';
      const isFocused = i === digits.length || (i === OTP_LENGTH - 1 && digits.length === OTP_LENGTH);

      boxes.push(
        <View
          key={i}
          style={[
            styles.otpBox,
            digit ? styles.otpBoxFilled : null,
            isFocused ? styles.otpBoxFocused : null,
            errorMessage ? styles.otpBoxError : null,
          ]}
        >
          <Text style={styles.otpDigit}>{digit}</Text>
        </View>
      );
    }
    return boxes;
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right', 'bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardView}
      >
        <View style={styles.content}>
          {/* Header */}
          <View style={styles.header}>
            <TouchableOpacity
              onPress={onBackToPhone}
              disabled={isLoading}
              style={styles.backButton}
              activeOpacity={0.7}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <ArrowLeft size={24} color="#0F172A" />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>OTP verification</Text>
          </View>

          {/* Form */}
          <View style={styles.formSection}>
            <Text style={styles.mainTitle}>Enter the OTP sent to</Text>
            <Text style={styles.phoneTitle}>{formattedPhone}</Text>

            {/* Interactive 6-digit box row */}
            <Pressable
              onPress={() => inputRef.current?.focus()}
              style={styles.boxesRow}
            >
              {renderBoxes()}
            </Pressable>

            {/* Hidden actual TextInput */}
            <TextInput
              ref={inputRef}
              style={styles.hiddenInput}
              keyboardType="number-pad"
              maxLength={OTP_LENGTH}
              value={otpCode}
              onChangeText={handleOtpChange}
              editable={!isLoading}
              autoFocus
              textContentType="oneTimeCode"
            />

            {/* Error Message */}
            {errorMessage ? (
              <Text style={styles.errorText}>{errorMessage}</Text>
            ) : null}

            {/* Verify Button */}
            <TouchableOpacity
              style={[
                styles.verifyButton,
                (!isValidOtp || isLoading) && styles.verifyButtonDisabled,
              ]}
              onPress={() => isValidOtp && !isLoading && onVerifyOtp(otpCode)}
              disabled={!isValidOtp || isLoading}
              activeOpacity={0.85}
            >
              {isLoading ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.verifyButtonText}>Verify OTP →</Text>
              )}
            </TouchableOpacity>

            {/* Resend Countdown */}
            <View style={styles.resendRow}>
              {cooldown > 0 ? (
                <Text style={styles.resendTimerText}>
                  Resend SMS in <Text style={styles.timerHighlight}>{cooldown}s</Text>
                </Text>
              ) : (
                <TouchableOpacity onPress={handleResend} disabled={isLoading} activeOpacity={0.7}>
                  <Text style={styles.resendLinkText}>Resend SMS</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  keyboardView: {
    flex: 1,
  },
  content: {
    flex: 1,
    paddingHorizontal: 24,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 12,
    marginBottom: 36,
  },
  backButton: {
    padding: 4,
    marginRight: 16,
  },
  headerTitle: {
    fontFamily: ServenticaTokens.fonts.SemiBold,
    fontSize: 18,
    color: '#0F172A',
  },
  formSection: {
    alignItems: 'center',
    paddingTop: 8,
  },
  mainTitle: {
    fontFamily: ServenticaTokens.fonts.Bold,
    fontSize: 22,
    color: '#0F172A',
    textAlign: 'center',
    marginBottom: 4,
  },
  phoneTitle: {
    fontFamily: ServenticaTokens.fonts.Bold,
    fontSize: 22,
    color: '#0F172A',
    textAlign: 'center',
    marginBottom: 36,
  },
  boxesRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    marginBottom: 24,
    width: '100%',
  },
  otpBox: {
    width: 48,
    height: 54,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  otpBoxFilled: {
    borderColor: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  otpBoxFocused: {
    borderColor: '#7C3AED',
    backgroundColor: '#FFFFFF',
  },
  otpBoxError: {
    borderColor: '#EF4444',
    backgroundColor: '#FEF2F2',
  },
  otpDigit: {
    fontFamily: ServenticaTokens.fonts.Bold,
    fontSize: 20,
    color: '#0F172A',
  },
  hiddenInput: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
  },
  errorText: {
    fontFamily: ServenticaTokens.fonts.Medium,
    fontSize: 13,
    color: '#EF4444',
    textAlign: 'center',
    marginBottom: 16,
  },
  verifyButton: {
    backgroundColor: '#7C3AED', // Premium Serventica Violet Purple
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    marginBottom: 20,
    shadowColor: '#7C3AED',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 3,
  },
  verifyButtonDisabled: {
    backgroundColor: '#CBD5E1',
    shadowOpacity: 0,
    elevation: 0,
  },
  verifyButtonText: {
    fontFamily: ServenticaTokens.fonts.Bold,
    fontSize: 16,
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  resendRow: {
    alignItems: 'center',
    marginTop: 8,
  },
  resendTimerText: {
    fontFamily: ServenticaTokens.fonts.Regular,
    fontSize: 14,
    color: '#94A3B8',
  },
  timerHighlight: {
    fontFamily: ServenticaTokens.fonts.SemiBold,
    color: '#64748B',
  },
  resendLinkText: {
    fontFamily: ServenticaTokens.fonts.SemiBold,
    fontSize: 14,
    color: '#D97706',
  },
});
