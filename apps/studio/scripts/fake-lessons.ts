/**
 * What the fake model says in `pnpm dev:fake`: a short scripted lesson for each
 * topic of the live page, in English and in Arabic, and a short follow-up for a
 * question. The reply is chosen from the prompt card the page sends (the topic's
 * instructions and its "Reply in <language>" line), so the cues name ids that
 * exist on that topic's board. Nothing here calls a model.
 */
import type { FakeReply } from '../test/fixtures/fake-ai.ts';

type Script = { first: string; follow: string };

const EN: Record<string, Script> = {
  triangle: {
    first:
      'Every triangle has three sides. {write tri}Here is one on the board. {show base}The bottom side is called the base. ' +
      '{write height}The height goes straight up from the base to the top corner. {show formula}The area is half of the base times the height. ' +
      '{pulse formula}Remember that rule.',
    follow:
      'Good question. {pulse height}The height always meets the base at a right angle. {pulse base}A longer base means a bigger area. ' +
      '{pulse formula}That is why the rule multiplies them.',
  },
  fractions: {
    first:
      'Let us add one half and one quarter. {pulse bar-1}Here is a bar of eight equal parts. {show fill-1}Half of it, four parts, is filled. ' +
      '{show label-1}That is one half. {show plus}Now we add {pulse bar-2}another bar. {show fill-2}A quarter fills two parts. ' +
      '{show label-2}That is one quarter. {show equals}Together they make {show fill-3}six parts out of eight. {show label-3}Three quarters.',
    follow:
      'Good question. {pulse fill-1}The first bar shows one half. {pulse fill-2}The second shows one quarter. ' +
      '{pulse fill-3}Joined, they cover three quarters.',
  },
  speed: {
    first:
      'Here is a road, and a car at the start. {show car}This car will drive to the finish. {show finish}{show finish-label}The finish is one hundred twenty kilometers away. ' +
      '{show distance}{show distance-label}That is the distance. {show time-label}The trip takes two hours. {move car 1080 400 3}Watch the car go. ' +
      '{show formula}Speed is distance divided by time. {pulse formula}Sixty kilometers every hour.',
    follow:
      'Good question. {pulse distance-label}Distance is how far. {pulse time-label}Time is how long. ' +
      '{pulse formula}Divide one by the other to get the speed.',
  },
};

const AR: Record<string, Script> = {
  triangle: {
    first:
      'لكل مثلث ثلاثة أضلاع. {write tri}هذا مثلث على اللوح. {show base}الضلع السفلي يسمى القاعدة. ' +
      '{write height}والارتفاع يصعد مستقيما من القاعدة إلى القمة. {show formula}مساحة المثلث تساوي نصف القاعدة في الارتفاع. ' +
      '{pulse formula}تذكر هذه القاعدة.',
    follow:
      'سؤال جيد. {pulse height}الارتفاع يلاقي القاعدة دائما بزاوية قائمة. {pulse base}وكلما طالت القاعدة زادت المساحة. ' +
      '{pulse formula}ولهذا نضرب القاعدة في الارتفاع.',
  },
  fractions: {
    first:
      'لنجمع نصفا وربعا. {pulse bar-1}هذا شريط من ثمانية أجزاء متساوية. {show fill-1}النصف أربعة أجزاء ملونة. ' +
      '{show label-1}هذا هو النصف. {show plus}ثم نضيف {pulse bar-2}شريطا آخر. {show fill-2}الربع جزءان ملونان. ' +
      '{show label-2}هذا هو الربع. {show equals}فيصبح المجموع {show fill-3}ستة أجزاء من ثمانية. {show label-3}أي ثلاثة أرباع.',
    follow:
      'سؤال جيد. {pulse fill-1}الشريط الأول يمثل النصف. {pulse fill-2}والثاني يمثل الربع. ' +
      '{pulse fill-3}وإذا جمعناهما غطيا ثلاثة أرباع.',
  },
  speed: {
    first:
      'هذا طريق وعليه سيارة عند البداية. {show car}ستسير هذه السيارة إلى النهاية. {show finish}{show finish-label}تبعد النهاية مئة وعشرين كيلومترا. ' +
      '{show distance}{show distance-label}هذه هي المسافة. {show time-label}وتستغرق الرحلة ساعتين. {move car 1080 400 3}انظر كيف تتحرك. ' +
      '{show formula}السرعة تساوي المسافة مقسومة على الزمن. {pulse formula}أي ستين كيلومترا في الساعة.',
    follow:
      'سؤال جيد. {pulse distance-label}المسافة هي مقدار البعد. {pulse time-label}والزمن هو مدة الرحلة. ' +
      '{pulse formula}اقسم الأولى على الثانية لتجد السرعة.',
  },
};

const TOPICS: [string, RegExp][] = [
  ['fractions', /adding one half/i],
  ['speed', /speed, distance and time/i],
  ['triangle', /area of a triangle/i],
];

/** Cut a reply into the chunks a streaming model would send. */
const chunks = (text: string, size = 14): string[] => text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? [text];

/**
 * The scripted reply for one model call. `inputs` is what the studio sent to the (fake) Workers AI binding: the
 * prompt card and the conversation, in either wire shape, so the whole object is read as text.
 */
export function lessonReply(inputs: unknown): FakeReply {
  const text = JSON.stringify(inputs);
  const topic = TOPICS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'triangle';
  const arabic = /Reply in ar\b/.test(text);
  const turns = (text.match(/"role":"user"/g) ?? []).length;
  const script = (arabic ? AR : EN)[topic] as Script;
  const reply = turns <= 1 ? script.first : script.follow;
  return { text: chunks(reply), usage: { input: 420, output: Math.ceil(reply.length / 3) }, delayMs: 15 };
}
