import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isAppReviewAccount } from '@/config/appReview';

describe('App Review access and safety', () => {
  it('routes only the authenticated reviewer identity to populated fictional data', () => {
    expect(isAppReviewAccount('tester@gmail.com')).toBe(true);
    expect(isAppReviewAccount(' TESTER@gmail.com ')).toBe(true);
    expect(isAppReviewAccount('member@example.com')).toBe(false);
  });

  it('makes every real block visible to the moderation queue', () => {
    const repository = readFileSync('src/data/repository.ts', 'utf8').toLowerCase();
    expect(repository).toContain("rpc('submit_report_rate_limited'");
    expect(repository).toContain("report_reason: 'member blocked'");
    expect(repository).toContain("from('blocks').insert");
  });

  it('does not claim unsupported background audio', () => {
    const plist = readFileSync('ios/Delos/Info.plist', 'utf8');
    const config = readFileSync('app.json', 'utf8');
    const cloudScript = readFileSync('ios/ci_scripts/ci_post_clone.sh', 'utf8');
    expect(plist).not.toContain('<string>audio</string>');
    expect(config).not.toContain('"expo-audio"');
    expect(cloudScript).toContain("grep -q '<string>audio</string>'");
  });

  it('gives reviewers populated data without disabling App Store purchases', () => {
    const context = readFileSync('src/store/AppContext.tsx', 'utf8');
    const repository = readFileSync('src/data/repository.ts', 'utf8');
    expect(repository).toContain("new DemoRepository('free')");
    expect(context).toContain('enableAppReviewRepository()');
    expect(context).toMatch(/enableAppReviewRepository\(\);\s+setDemoMode\(false\)/);
  });

  it('shows report and block controls directly on member profiles', () => {
    const profile = readFileSync('app/profile/[id].tsx', 'utf8');
    expect(profile).toContain('Safety controls');
    expect(profile).toContain('label="Report"');
    expect(profile).toContain('label="Block"');
    expect(profile).toContain('removed from Discovery, Matches, and Messages immediately');
  });

  it('presents legal documents before acceptance during account creation only', () => {
    const signIn = readFileSync('app/auth/signin.tsx', 'utf8');
    const signUp = readFileSync('app/auth/signup.tsx', 'utf8');
    expect(signIn).not.toContain('legalAccepted');
    expect(signUp.indexOf('<View style={styles.legalLinks}>')).toBeLessThan(
      signUp.indexOf("onPress={() => setLegalAccepted"),
    );
  });
});
