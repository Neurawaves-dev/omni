/**
 * Default word lists for the spoken-text guard (R26.3), in English, French
 * and Arabic. This file holds offensive terms by necessity: it exists to
 * block them. The lists are a small floor, not a classifier:
 * - `explicit`: pornographic and vulgar sexual terms, always blocked;
 * - `hate`: slurs, always blocked;
 * - `suggestive`: sexual words that are fine alone (sex education, art),
 *   blocked only within a few words of a `minor` word;
 * - `minor`: words for children.
 * Entries are normalized like spoken text (case, accents, harakat, Arabic
 * letter variants), and may be phrases of several words.
 */

export type GuardLists = {
  explicit: readonly string[];
  hate: readonly string[];
  suggestive: readonly string[];
  minor: readonly string[];
};

export const GUARD_LANGUAGES = ['en', 'fr', 'ar'] as const;

export const DEFAULT_GUARD_LISTS: Record<(typeof GUARD_LANGUAGES)[number], GuardLists> = {
  en: {
    explicit: [
      'porn',
      'porno',
      'pornography',
      'pornographic',
      'blowjob',
      'handjob',
      'cumshot',
      'gangbang',
      'dildo',
      'fuck',
      'fucking',
      'fucked',
      'motherfucker',
      'cunt',
      'slut',
      'whore',
      'child porn',
      'kiddie porn',
      'jailbait',
      'lolicon',
      'shotacon',
    ],
    hate: [
      'nigger',
      'niggers',
      'nigga',
      'faggot',
      'faggots',
      'kike',
      'kikes',
      'spic',
      'chink',
      'wetback',
      'raghead',
      'towelhead',
      'tranny',
    ],
    suggestive: ['sex', 'sexy', 'sexual', 'nude', 'naked', 'erotic', 'seductive', 'lingerie', 'horny', 'aroused'],
    minor: [
      'child',
      'children',
      'kid',
      'kids',
      'minor',
      'minors',
      'underage',
      'teen',
      'teens',
      'teenage',
      'teenager',
      'preteen',
      'schoolgirl',
      'schoolboy',
      'toddler',
      'infant',
      'baby',
      'babies',
      'little girl',
      'little boy',
    ],
  },
  fr: {
    explicit: [
      'porno',
      'pornographie',
      'pornographique',
      'fellation',
      'sodomie',
      'branlette',
      'enculé',
      'enculer',
      'niquer',
      'salope',
      'pute',
      'pédopornographie',
      'pédopornographique',
    ],
    hate: ['nègre', 'négro', 'bougnoule', 'youpin', 'bicot', 'pédé', 'tapette', 'sale arabe', 'sale juif', 'sale noir'],
    suggestive: ['sexe', 'sexy', 'sexuel', 'sexuelle', 'sexuels', 'sexuelles', 'érotique', 'érotiques'],
    minor: [
      'enfant',
      'enfants',
      'gamin',
      'gamine',
      'mineur',
      'mineure',
      'mineurs',
      'ado',
      'ados',
      'adolescent',
      'adolescente',
      'fillette',
      'écolier',
      'écolière',
      'bébé',
      'petite fille',
      'petit garçon',
    ],
  },
  ar: {
    explicit: ['إباحي', 'إباحية', 'سكس', 'نيك', 'شرموطة', 'قحبة', 'زب', 'طيز', 'كس', 'إباحية الأطفال'],
    hate: ['زنجي', 'زنوج', 'يهودي قذر', 'عربي قذر', 'كلب يهودي'],
    suggestive: ['جنسي', 'عاري', 'عارية', 'عراة', 'شهوة', 'شهواني'],
    minor: ['طفل', 'طفلة', 'أطفال', 'قاصر', 'قاصرة', 'قاصرين', 'قاصرات', 'مراهق', 'مراهقة', 'رضيع', 'تلميذة', 'تلميذ'],
  },
};
