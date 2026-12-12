import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { PrimaryButton } from '@/components/netmind-ui';
import { useNetmindTheme } from '@/contexts/netmind-theme';
import { apiRequest } from '@/lib/api';

export default function PasswordRecoveryScreen() {
  const { account } = useLocalSearchParams<{ account?: string }>();
  const { colors } = useNetmindTheme();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingAccount, setLoadingAccount] = useState(Boolean(account));

  useEffect(() => {
    if (!account) return;
    AsyncStorage.getItem('netmind_user').then((value) => {
      const user = value ? JSON.parse(value) : null;
      setEmail(user?.email || '');
    }).catch(() => Alert.alert('Account unavailable', 'Please sign in again.'))
      .finally(() => setLoadingAccount(false));
  }, [account]);

  const requestCode = async () => {
    if (!email.trim()) { Alert.alert('Email required', 'Enter your registered email address.'); return; }
    setBusy(true);
    try {
      await apiRequest('/auth/player-password-reset/request', { method: 'POST', body: JSON.stringify({ email: email.trim() }) });
      setSent(true);
      Alert.alert('Check your email', 'If an eligible player account exists, a code has been sent. Check your spam folder too.');
    } catch (error) { Alert.alert('Unable to request code', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const resetPassword = async () => {
    if (!/^\d{6}$/.test(code.replace(/\D/g, ''))) { Alert.alert('Invalid code', 'Enter the six-digit code from your email.'); return; }
    if (password.length < 6 || password !== confirmation) { Alert.alert('Check your password', 'Use at least 6 characters and make sure both passwords match.'); return; }
    setBusy(true);
    try {
      await apiRequest('/auth/player-password-reset/confirm', { method: 'POST', body: JSON.stringify({ email: email.trim(), code, new_password: password }) });
      Alert.alert('Password updated', 'Your new password is ready to use.', [{ text: 'OK', onPress: () => router.back() }]);
    } catch (error) { Alert.alert('Unable to update password', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const inputStyle = [styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.wash }];
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.surface }]}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[styles.title, { color: colors.ink }]}>{account ? 'Change password' : 'Forgot password'}</Text>
        <Text style={{ color: colors.muted }}>We will send a six-digit code to your connected email address.</Text>
        <Text style={{ color: colors.ink }}>Email</Text>
        <TextInput accessibilityLabel="Email" autoCapitalize="none" autoCorrect={false} editable={!account && !sent && !busy} keyboardType="email-address" onChangeText={setEmail} placeholder="Your registered email" placeholderTextColor={colors.muted} style={inputStyle} value={email} />
        {sent && <View style={styles.fields}>
          <Text style={{ color: colors.ink }}>Verification code</Text>
          <TextInput accessibilityLabel="Verification code" keyboardType="number-pad" maxLength={7} onChangeText={setCode} placeholder="6-digit code" placeholderTextColor={colors.muted} style={inputStyle} value={code} />
          <Text style={{ color: colors.ink }}>New password</Text>
          <TextInput accessibilityLabel="New password" autoCapitalize="none" secureTextEntry onChangeText={setPassword} placeholder="At least 6 characters" placeholderTextColor={colors.muted} style={inputStyle} value={password} />
          <Text style={{ color: colors.ink }}>Confirm new password</Text>
          <TextInput accessibilityLabel="Confirm new password" autoCapitalize="none" secureTextEntry onChangeText={setConfirmation} placeholder="Repeat new password" placeholderTextColor={colors.muted} style={inputStyle} value={confirmation} />
          <PrimaryButton title={busy ? 'Saving...' : 'Update password'} disabled={busy} onPress={resetPassword} />
        </View>}
        <PrimaryButton title={busy ? 'Please wait...' : sent ? 'Resend code' : 'Send code'} disabled={busy || loadingAccount} onPress={requestCode} variant={sent ? 'outline' : undefined} />
        <PrimaryButton title="Back" variant="outline" disabled={busy} onPress={() => router.back()} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 24, gap: 14 },
  title: { fontSize: 26, fontWeight: '800' },
  input: { borderWidth: 1, borderRadius: 8, padding: 12, minHeight: 48 },
  fields: { gap: 12 },
});
