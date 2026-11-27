import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { isAppReviewAccount } from '@/config/appReview';
import { DemoRepository } from '@/data/demoRepository';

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
    expect(cloudScript).toContain('check_background_audio.sh');
    expect(readFileSync('ios/ci_scripts/ci_post_xcodebuild.sh', 'utf8')).toContain(
      'CI_ARCHIVE_PATH',
    );
  });

  it('gives reviewers populated data without disabling App Store purchases', () => {
    const context = readFileSync('src/store/AppContext.tsx', 'utf8');
    const repository = readFileSync('src/data/repository.ts', 'utf8');
    expect(repository).toMatch(/new DemoRepository\(\s*'free',/);
    expect(repository).toContain("category: 'Safety'");
    expect(context).toContain('enableAppReviewRepository()');
    expect(context).toMatch(/enableAppReviewRepository\(\);\s+setDemoMode\(false\)/);
  });

  it('sends real safety notices through the review repository adapter and hides blocked content', async () => {
    const submitSafetyNotice = vi.fn().mockResolvedValue(undefined);
    const repo = new DemoRepository('free', submitSafetyNotice);
    const [conversation] = await repo.listConversations();
    if (!conversation) throw new Error('Missing seeded review conversation');
    expect(await repo.listMessages(conversation.id)).not.toHaveLength(0);
    await repo.report(conversation.profileId, 'Harassment', 'Review exercise');
    await repo.block(conversation.profileId);
    expect(submitSafetyNotice).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        action: 'report',
        reason: 'Harassment',
      }),
    );
    expect(submitSafetyNotice).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        action: 'block',
        profile: expect.objectContaining({ id: conversation.profileId }),
      }),
    );
    expect(await repo.getProfile(conversation.profileId)).toBeNull();
    expect(await repo.listConversations()).not.toContainEqual(conversation);
    expect(await repo.listMessages(conversation.id)).toEqual([]);
    expect(
      (await repo.listProfiles()).some((profile) => profile.id === conversation.profileId),
    ).toBe(false);
    expect(
      (await repo.listBandCalls()).some((call) => call.creatorId === conversation.profileId),
    ).toBe(false);
  });

  it('does not mark a review block successful when the safety queue request fails', async () => {
    const repo = new DemoRepository('free', vi.fn().mockRejectedValue(new Error('unavailable')));
    const [profile] = await repo.listProfiles();
    if (!profile) throw new Error('Missing seeded review profile');
    await expect(repo.block(profile.id)).rejects.toThrow('unavailable');
    expect(await repo.getProfile(profile.id)).toEqual(profile);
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
      signUp.indexOf('onPress={() => setLegalAccepted'),
    );
  });
});
