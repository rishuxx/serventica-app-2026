import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  NativeModules,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Bell, ExternalLink } from 'lucide-react-native';
import { useAuth } from '../../../context/AuthContext';
import { supabase } from '../../../lib/supabase/client';

interface NotificationSettingsScreenProps {
  onBack: () => void;
}

interface PrefsState {
  booking_updates: boolean;
  service_reminders: boolean;
  messages: boolean;
  payments_and_payouts: boolean;
  promotions: boolean;
  account_alerts: boolean;
}

const DEFAULT_PREFS: PrefsState = {
  booking_updates: true,
  service_reminders: true,
  messages: true,
  payments_and_payouts: true,
  promotions: true,
  account_alerts: true,
};

export const NotificationSettingsScreen: React.FC<NotificationSettingsScreenProps> = ({
  onBack,
}) => {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [prefs, setPrefs] = useState<PrefsState>(DEFAULT_PREFS);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!user?.id) {
        setLoading(false);
        return;
      }
      try {
        const { data } = await supabase
          .from('notification_preferences')
          .select('*')
          .eq('user_id', user.id)
          .eq('app_type', 'servetnica-app')
          .maybeSingle();

        if (active && data) {
          setPrefs({
            booking_updates: data.booking_updates ?? true,
            service_reminders: data.service_reminders ?? true,
            messages: data.messages ?? true,
            payments_and_payouts: data.payments_and_payouts ?? true,
            promotions: data.promotions ?? true,
            account_alerts: data.account_alerts ?? true,
          });
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user?.id]);

  const togglePref = useCallback(
    async (key: keyof PrefsState) => {
      const next = { ...prefs, [key]: !prefs[key] };
      setPrefs(next);
      if (!user?.id) return;

      await supabase.from('notification_preferences').upsert(
        {
          user_id: user.id,
          app_type: 'servetnica-app',
          ...next,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,app_type' },
      );
    },
    [prefs, user?.id],
  );

  const items: Array<{ key: keyof PrefsState; title: string; subtitle: string }> = [
    {
      key: 'booking_updates',
      title: 'Booking & Service Updates',
      subtitle: 'Partner assignment, arrival, start, and completion alerts',
    },
    {
      key: 'service_reminders',
      title: 'Service Reminders',
      subtitle: 'Reminders before your scheduled booking starts',
    },
    {
      key: 'messages',
      title: 'Partner Messages',
      subtitle: 'Direct chat messages from your assigned partner',
    },
    {
      key: 'payments_and_payouts',
      title: 'Payments & Refunds',
      subtitle: 'Payment confirmations, failures, and refund status',
    },
    {
      key: 'promotions',
      title: 'Offers & Promotions',
      subtitle: 'Discounts, seasonal deals, and loyalty rewards',
    },
    {
      key: 'account_alerts',
      title: 'Account & Security',
      subtitle: 'Important account and policy notifications',
    },
  ];

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <ArrowLeft size={22} color="#1E242B" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Notification Settings</Text>
        <View style={{ width: 36 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#1E242B" />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <TouchableOpacity
            style={styles.systemCard}
            onPress={() => {
              if (NativeModules.NotifeeApiModule) {
                const notifee = require('@notifee/react-native').default;
                void notifee.openNotificationSettings();
              } else {
                void Linking.openSettings();
              }
            }}
          >
            <View style={styles.systemIcon}>
              <Bell size={18} color="#1E242B" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.systemTitle}>Device Notification Settings</Text>
              <Text style={styles.systemSubtitle}>
                Manage OS permissions, sounds, and channels
              </Text>
            </View>
            <ExternalLink size={18} color="#64748B" />
          </TouchableOpacity>

          <View style={styles.card}>
            {items.map((item, idx) => (
              <View
                key={item.key}
                style={[styles.row, idx < items.length - 1 && styles.rowBorder]}
              >
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{item.title}</Text>
                  <Text style={styles.rowSubtitle}>{item.subtitle}</Text>
                </View>
                <Switch
                  value={prefs[item.key]}
                  onValueChange={() => void togglePref(item.key)}
                  trackColor={{ false: '#CBD5E1', true: '#1E242B' }}
                  thumbColor="#FFFFFF"
                />
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FCFBF7' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#ECE7DC',
  },
  backBtn: { padding: 6 },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#1E242B' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 16 },
  systemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E8E3D9',
    gap: 12,
  },
  systemIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F3EFE6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  systemTitle: { fontSize: 14, fontWeight: '700', color: '#1E242B' },
  systemSubtitle: { fontSize: 12, color: '#64748B', marginTop: 2 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8E3D9',
    paddingHorizontal: 14,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    gap: 12,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#F1EDE4' },
  rowText: { flex: 1 },
  rowTitle: { fontSize: 14.5, fontWeight: '600', color: '#1E242B' },
  rowSubtitle: { fontSize: 12, color: '#64748B', marginTop: 2, lineHeight: 16 },
});
