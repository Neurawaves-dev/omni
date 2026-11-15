/**
 * Loudness targets by platform. Every row cites where its numbers come from;
 * rows whose owner publishes no number are marked unverified and give the
 * value third-party measurements report. Checked 2026-11-15.
 */
import { didYouMean } from '@omni/core';
import { audioError } from '../errors.ts';

export type LoudnessTarget = {
  id: string;
  name: string;
  /** Integrated loudness to normalize to, in LUFS. */
  integrated: number;
  /** Highest true peak the platform asks for, in dBTP, when it states one. */
  truePeak?: number;
  /** Accepted deviation from the target, in LU, when the platform states one. */
  tolerance?: number;
  /** True when the number comes from the platform's own published guidance. */
  verified: boolean;
  source: string;
  note?: string;
};

export const LOUDNESS_TARGETS: readonly LoudnessTarget[] = [
  {
    id: 'spotify',
    name: 'Spotify (normal)',
    integrated: -14,
    truePeak: -1,
    verified: true,
    source: 'https://support.spotify.com/us/artists/article/loudness-normalization/',
    note: 'Keep true peak under -2 dBTP for masters louder than -14 LUFS. Premium "loud" is -11 and "quiet" -19.',
  },
  {
    id: 'spotify-loud',
    name: 'Spotify (loud)',
    integrated: -11,
    truePeak: -2,
    verified: true,
    source: 'https://support.spotify.com/us/artists/article/loudness-normalization/',
  },
  {
    id: 'apple-podcasts',
    name: 'Apple Podcasts',
    integrated: -16,
    truePeak: -1,
    tolerance: 1,
    verified: true,
    source: 'https://podcasters.apple.com/support/893-audio-requirements',
  },
  {
    id: 'ebu-r128',
    name: 'EBU R 128 broadcast',
    integrated: -23,
    truePeak: -1,
    tolerance: 0.5,
    verified: true,
    source: 'https://tech.ebu.ch/docs/r/r128.pdf',
    note: 'R 128-2023: +-1.0 LU is allowed where the target is not practical, for example live programmes.',
  },
  {
    id: 'atsc-a85',
    name: 'ATSC A/85 (US television)',
    integrated: -24,
    tolerance: 2,
    verified: true,
    source: 'https://www.atsc.org/wp-content/uploads/2025/06/A85-2013-with-Corrigendum-No-1.pdf',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    integrated: -14,
    verified: false,
    source:
      'Unverified: YouTube publishes no number; third-party measurements report about -14 LUFS, turned down only.',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    integrated: -14,
    verified: false,
    source: 'Unverified: no published target; -14 LUFS is the common streaming default.',
  },
  {
    id: 'instagram',
    name: 'Instagram and Facebook',
    integrated: -14,
    verified: false,
    source: 'Unverified: no published target; -14 LUFS is the common streaming default.',
  },
  {
    id: 'apple-music',
    name: 'Apple Music (Sound Check)',
    integrated: -16,
    verified: false,
    source: 'Unverified: Apple publishes no number for Sound Check; third parties report -16 LUFS.',
  },
  {
    id: 'tidal',
    name: 'TIDAL',
    integrated: -14,
    verified: false,
    source: 'Unverified: third-party guides report -14 LUFS.',
  },
  {
    id: 'amazon-music',
    name: 'Amazon Music',
    integrated: -14,
    verified: false,
    source: 'Unverified: third-party guides report -14 LUFS (some say -13).',
  },
  {
    id: 'deezer',
    name: 'Deezer',
    integrated: -15,
    verified: false,
    source: 'Unverified: third-party guides report -15 LUFS (some say -14).',
  },
  {
    id: 'netflix',
    name: 'Netflix',
    integrated: -27,
    truePeak: -2,
    tolerance: 2,
    verified: false,
    source:
      'Unverified: the Netflix partner page could not be fetched; production-expert.com reports -27 LKFS within 2 LU.',
    note: 'Netflix measures dialogue-gated loudness; this meter measures the full mix, so treat the number as a guide.',
  },
];

export const PLATFORM_IDS: readonly string[] = LOUDNESS_TARGETS.map((t) => t.id);

/** The target for a platform id. Throws OMNI_AUDIO_UNKNOWN_PLATFORM. */
export function loudnessTarget(platform: string): LoudnessTarget {
  const target = LOUDNESS_TARGETS.find((t) => t.id === platform);
  if (target === undefined) {
    throw audioError(
      'OMNI_AUDIO_UNKNOWN_PLATFORM',
      `No loudness target for "${platform}".${didYouMean(platform, PLATFORM_IDS)}`,
    );
  }
  return target;
}
