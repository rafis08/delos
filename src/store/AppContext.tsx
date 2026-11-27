import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { demoUser } from '@/data/demoData';
import {
  enableAppReviewRepository,
  enableDemoRepository,
  enableSupabaseRepository,
  repository,
  supabase,
} from '@/data/repository';
import { MusicianProfile, NotificationItem, UserSettings } from '@/types';
import { requestPushToken } from '@/services/push';
import { demoModeEnabled } from '@/config/runtime';
import { authRedirects } from '@/config/auth';
import { authLinkRoute, establishSessionFromAuthLink } from '@/domain/authLinks';
import { PRIVACY_VERSION, TERMS_VERSION } from '@/config/legal';
import { isAppReviewAccount } from '@/config/appReview';

type AppState = {
  ready: boolean;
  authenticated: boolean;
  configured: boolean;
  onboarded: boolean;
  offline: boolean;
  userId: string | null;
  profile: MusicianProfile | null;
  notifications: NotificationItem[];
  settings: UserSettings;
  demoMode: boolean;
  enterDemo(): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signUp(
    email: string,
    password: string,
    adultAttested: boolean,
    legalAccepted: boolean,
  ): Promise<'confirmed' | 'verify'>;
  resendVerification(email: string): Promise<void>;
  resetPassword(email: string): Promise<void>;
  signOut(): Promise<void>;
  finishOnboarding(profile: MusicianProfile): Promise<void>;
  updateProfile(profile: MusicianProfile): Promise<void>;
  uploadMedia(uri: string, mimeType: string, title: string): Promise<void>;
  uploadProfilePhoto(uri: string, mimeType: string): Promise<void>;
  like(id: string): Promise<boolean>;
  pass(id: string): Promise<void>;
  block(id: string): Promise<void>;
  deleteAccount(): Promise<void>;
  markNotificationsRead(): Promise<void>;
  updateSettings(next: Partial<UserSettings>): void;
};

const Context = createContext<AppState | null>(null);
const hasVerifiedEmail = (session: Session | null) => Boolean(session?.user.email_confirmed_at);
const defaultSettings: UserSettings = {
  notifications: true,
  discoveryVisible: true,
  showAvailableNow: true,
  incognito: false,
};
const needRepo = () => {
  if (!repository) throw new Error('The data service is not available.');
  return repository;
};
const referralCodeFromUrl = (url: string) => {
  const path = Linking.parse(url).path || '';
  const match = path.match(/^invite\/([A-Za-z0-9]{8,16})$/);
  return match?.[1]?.toUpperCase() || null;
};
const getInstallId = async () => {
  const key = 'delos:install-id';
  const existing = await AsyncStorage.getItem(key);
  if (existing) return existing;
  const created = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  await AsyncStorage.setItem(key, created);
  return created;
};

export function AppProvider({ children }: React.PropsWithChildren) {
  const [ready, setReady] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<MusicianProfile | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [settings, setSettings] = useState(defaultSettings);
  const [demoMode, setDemoMode] = useState(false);

  useEffect(() => {
    const handleAuthLink = async (url: string | null) => {
      if (!url) return;
      const parsed = Linking.parse(url);
      const expected = Linking.parse(Linking.createURL('/'));
      const trustedOrigin =
        parsed.scheme === 'delos' ||
        (parsed.scheme === 'https' && parsed.hostname === 'delosmusic.app') ||
        (['http', 'https'].includes(parsed.scheme || '') &&
          parsed.scheme === expected.scheme &&
          parsed.hostname === expected.hostname);
      if (!trustedOrigin) return;
      const referralCode = referralCodeFromUrl(url);
      if (referralCode) {
        const existingSession = supabase ? (await supabase.auth.getSession()).data.session : null;
        if (existingSession) {
          router.push('/invite');
          return;
        }
        await AsyncStorage.setItem('delos:referral-code', referralCode);
        router.push({ pathname: '/auth/signup', params: { referral: referralCode } });
        return;
      }
      if (!supabase || !authLinkRoute(url)) return;
      try {
        await establishSessionFromAuthLink(supabase, url);
        if (authLinkRoute(url) === 'auth/update-password') {
          router.replace('/auth/update-password');
        }
      } catch {
        // The destination screen presents an actionable expired-link message.
      }
    };
    void Linking.getInitialURL().then(handleAuthLink);
    const subscription = Linking.addEventListener('url', ({ url }) => void handleAuthLink(url));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let active = true;
    const load = async (session: Session | null) => {
      if (!active) return;
      const id = hasVerifiedEmail(session) ? session!.user.id : null;
      if (id && isAppReviewAccount(session?.user.email)) {
        enableAppReviewRepository();
        // Review data is fictional and populated, but this is not ordinary demo
        // mode: Apple must be able to open the real App Store purchase flow.
        setDemoMode(false);
        setUserId('me');
        setProfile(demoUser);
        setNotifications(await needRepo().listNotifications());
        setReady(true);
        return;
      }
      enableSupabaseRepository();
      setDemoMode(false);
      setUserId(id);
      if (id && repository) {
        try {
          const [nextProfile, nextNotifications] = await Promise.all([
            repository.getProfile(id),
            repository.listNotifications(),
          ]);
          setProfile(nextProfile);
          setNotifications(nextNotifications);
          if (nextProfile) void repository.qualifyMyReferral().catch(() => undefined);
        } catch {
          setProfile(null);
          setNotifications([]);
        }
      } else {
        setProfile(null);
        setNotifications([]);
      }
      setReady(true);
    };
    let unsubscribe: (() => void) | undefined;
    void AsyncStorage.getItem('delos:settings')
      .then((value) => value && setSettings(JSON.parse(value)))
      .catch(() => undefined);
    void AsyncStorage.getItem('delos:demo').then(async (flag) => {
      if (flag === 'true' && demoModeEnabled) {
        enableDemoRepository();
        setDemoMode(true);
        setUserId('me');
        setProfile(demoUser);
        setNotifications(await needRepo().listNotifications());
        setReady(true);
        return;
      }
      if (flag === 'true') await AsyncStorage.removeItem('delos:demo');
      enableSupabaseRepository();
      if (!supabase) {
        setReady(true);
        return;
      }
      const { data: sessionData } = await supabase.auth.getSession();
      await load(sessionData.session);
      const { data } = supabase.auth.onAuthStateChange((_event, session) => void load(session));
      unsubscribe = () => data.subscription.unsubscribe();
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const value = useMemo<AppState>(
    () => ({
      ready,
      authenticated: Boolean(userId),
      configured: Boolean(supabase),
      onboarded: Boolean(profile),
      offline: false,
      userId,
      profile,
      notifications,
      settings,
      demoMode,
      enterDemo: async () => {
        if (!demoModeEnabled) throw new Error('Demo mode is not available in this build.');
        enableDemoRepository();
        await AsyncStorage.setItem('delos:demo', 'true');
        setDemoMode(true);
        setUserId('me');
        setProfile(demoUser);
        setNotifications(await needRepo().listNotifications());
      },
      signIn: async (email, password) => {
        if (!supabase) throw new Error('Supabase is not configured.');
        enableSupabaseRepository();
        await AsyncStorage.removeItem('delos:demo');
        setDemoMode(false);
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (error) throw error;
        if (!data.user.email_confirmed_at) {
          await supabase.auth.signOut({ scope: 'local' });
          throw new Error('Confirm your email before signing in. Check your inbox for the link.');
        }
        if (isAppReviewAccount(data.user.email)) {
          enableAppReviewRepository();
          setDemoMode(false);
          setUserId('me');
          setProfile(demoUser);
          setNotifications(await needRepo().listNotifications());
        }
      },
      signUp: async (email, password, adultAttested, legalAccepted) => {
        if (!supabase) throw new Error('Supabase is not configured.');
        if (!adultAttested) throw new Error('You must confirm that you are 18 or older.');
        if (!legalAccepted) throw new Error('Accept the Terms of Use and Privacy Policy.');
        const acceptedAt = new Date().toISOString();
        const [referralCode, installId] = await Promise.all([
          AsyncStorage.getItem('delos:referral-code'),
          getInstallId(),
        ]);
        const { data, error } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: {
            emailRedirectTo: authRedirects.confirmEmail,
            data: {
              adult_attested_at: acceptedAt,
              terms_accepted_at: acceptedAt,
              terms_version: TERMS_VERSION,
              privacy_accepted_at: acceptedAt,
              privacy_version: PRIVACY_VERSION,
              ...(referralCode
                ? { referral_code: referralCode, referral_install_id: installId }
                : {}),
            },
          },
        });
        if (error) throw error;
        if (referralCode) await AsyncStorage.removeItem('delos:referral-code');
        return data.session && data.user?.email_confirmed_at ? 'confirmed' : 'verify';
      },
      resendVerification: async (email) => {
        if (!supabase) throw new Error('Supabase is not configured.');
        const { error } = await supabase.auth.resend({
          type: 'signup',
          email: email.trim().toLowerCase(),
          options: { emailRedirectTo: authRedirects.confirmEmail },
        });
        if (error) throw error;
      },
      resetPassword: async (email) => {
        if (!supabase) throw new Error('Supabase is not configured.');
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
          redirectTo: authRedirects.updatePassword,
        });
        if (error) throw error;
      },
      signOut: async () => {
        await AsyncStorage.removeItem('delos:demo');
        if (supabase) await supabase.auth.signOut({ scope: 'local' });
        enableSupabaseRepository();
        setDemoMode(false);
        setUserId(null);
        setProfile(null);
      },
      finishOnboarding: async (next) => {
        if (!userId) throw new Error('Your session expired. Please sign in again.');
        const saved = { ...next, id: userId };
        await needRepo().saveProfile(saved);
        await needRepo()
          .qualifyMyReferral()
          .catch(() => false);
        setProfile(saved);
      },
      updateProfile: async (next) => {
        await needRepo().saveProfile(next);
        setProfile(next);
      },
      uploadMedia: async (uri, mimeType, title) => {
        if (!userId) throw new Error('Sign in before uploading media.');
        await needRepo().uploadMedia(userId, uri, mimeType, title);
        const updated = await needRepo().getProfile(userId);
        if (updated) setProfile(updated);
      },
      uploadProfilePhoto: async (uri, mimeType) => {
        if (!userId) throw new Error('Sign in before uploading a profile photo.');
        await needRepo().uploadProfilePhoto(userId, uri, mimeType);
        const updated = await needRepo().getProfile(userId);
        if (updated) setProfile(updated);
      },
      like: async (id) => (await needRepo().like(id)).matched,
      pass: async (id) => needRepo().pass(id),
      block: async (id) => needRepo().block(id),
      deleteAccount: async () => {
        await needRepo().deleteAccount();
        await Promise.all([
          AsyncStorage.removeItem('delos:demo'),
          AsyncStorage.removeItem('delos:settings'),
        ]);
        await supabase?.auth.signOut({ scope: 'local' });
        enableSupabaseRepository();
        setDemoMode(false);
        setUserId(null);
        setProfile(null);
        setNotifications([]);
        setSettings(defaultSettings);
      },
      markNotificationsRead: async () => {
        await needRepo().markNotificationsRead();
        setNotifications((items) => items.map((item) => ({ ...item, read: true })));
      },
      updateSettings: (next) =>
        setSettings((previous) => {
          const result = { ...previous, ...next };
          void AsyncStorage.setItem('delos:settings', JSON.stringify(result));
          void needRepo()
            .saveSettings(result)
            .catch(() => undefined);
          if (next.notifications === true && !demoMode)
            void requestPushToken()
              .then(
                (device) => device && needRepo().registerPushDevice(device.token, device.platform),
              )
              .catch(() => undefined);
          return result;
        }),
    }),
    [ready, userId, profile, notifications, settings, demoMode],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp() {
  const value = useContext(Context);
  if (!value) throw new Error('useApp must be inside AppProvider');
  return value;
}
