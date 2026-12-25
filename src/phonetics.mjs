import { createRequire } from 'node:module';
import { plainWords, sensitive, maxSoundHints } from './lexicon.mjs';

const localRequire = createRequire(import.meta.url);
let pinyin;
// Load the local pronunciation table outside the recording path.
export function warmPhonetics() {
  if (pinyin) return;
  pinyin = localRequire('pinyin-pro').pinyin;
  // Prime the lazy segmenter before the first result needs a sound comparison.
  pinyin('中文语音', { toneType: 'none', type: 'array' });
}
export function syllables(han) {
  warmPhonetics();
  return pinyin(han, { toneType: 'none', type: 'array' });
}

let countedTerms;
// Unlike the loose name search, a homophone involving a number must also
// match every tone. For instance, 无 and 五 are not interchangeable.
export function parameterTerm(heard) {
  warmPhonetics();
  const tones = (s) => pinyin(s, { toneType: 'num', type: 'array' }).join('.');
  countedTerms ??= new Map([...'一二两三四五六七八九十'].map((n) => [tones(n + '参数'), n + '参数']));
  return countedTerms.get(tones(heard));
}
// A conservative sound key for English names and product spellings. Keep
// vowel groups and most consonants, and require a complete word sequence.
function latinKey(value) {
  return value
    .toLowerCase()
    .replace(/[ -]/g, '')
    .replace(/ph/g, 'f')
    .replace(/ck|qu/g, 'k')
    .replace(/c(?=[iye])/g, 's')
    .replace(/c/g, 'k')
    .replace(/z/g, 's')
    .replace(/(.)\1+/g, '$1')
    .replace(/[aeiouy]+/g, 'a');
}
export function indexSounds(entries) {
  const sounds = new Map(),
    sizes = new Set();
  let latin = false;
  for (const { term } of entries) {
    let key;
    if (/^[\u3400-\u9fff]{3,7}$/u.test(term)) {
      key = syllables(term).join('.');
      sizes.add(term.length);
    } else if (/^(?=.{6,32}$)[a-z]+(?:[ -][a-z]+){0,2}$/i.test(term) && /[A-Z]/.test(term)) {
      key = latinKey(term);
      if (key.length < 5) continue;
      latin = true;
    } else continue;
    const previous = sounds.get(key);
    // Same sound with two spellings is ambiguous. Never choose arbitrarily.
    sounds.set(key, previous === undefined || previous === term ? term : null);
  }
  return { sounds, sizes, latin };
}
export function suggestionsFor(transcript, indexes, matched) {
  if (!transcript || sensitive.test(transcript)) return [];
  const text = plainWords(transcript).normalize('NFKC').slice(0, 1600);
  const seen = new Set([...matched].map((row) => row.term.toLowerCase()));
  const sizes = [...new Set(indexes.flatMap((index) => [...index.sizes]))].sort((a, b) => b - a);
  const latin = indexes.some((index) => index.latin);
  const hints = [];
  function consider(heard, key) {
    const terms = new Set(
      indexes.map((index) => index.sounds.get(key)).filter((value) => value !== undefined),
    );
    const [term] = terms;
    if (terms.size !== 1 || !term || seen.has(term.toLowerCase()) || seen.has(heard.toLowerCase()))
      return false;
    const compact = (value) => value.toLowerCase().replace(/[ -]/g, '');
    if (compact(term) === compact(heard)) return false;
    hints.push({ heard, term });
    seen.add(term.toLowerCase());
    return true;
  }
  for (const [run] of text.matchAll(/[\u3400-\u9fff]+|[a-z0-9_]+(?:[ -]+[a-z0-9_]+)*/giu)) {
    if (hints.length === maxSoundHints) break;
    if (/^[\u3400-\u9fff]/u.test(run)) {
      if (!sizes.length || run.length < 3) continue;
      const sounds = syllables(run);
      for (let start = 0; start < run.length && hints.length < maxSoundHints; start++) {
        for (const size of sizes) {
          if (start + size > run.length) continue;
          if (consider(run.slice(start, start + size), sounds.slice(start, start + size).join('.'))) {
            start += size - 1;
            break;
          }
        }
      }
    } else if (latin) {
      const words = [...run.matchAll(/[a-z0-9_]+/gi)];
      for (let i = 0; i < words.length && hints.length < maxSoundHints; i++) {
        for (let j = Math.min(i + 2, words.length - 1); j >= i; j--) {
          const heard = run.slice(words[i].index, words[j].index + words[j][0].length);
          if (heard.length < 5 || heard.length > 32 || /[\d_]/.test(heard)) continue;
          if (consider(heard, latinKey(heard))) {
            i = j;
            break;
          }
        }
      }
    }
  }
  return hints;
}

// A sound match alone cannot identify a person or even a word boundary.
// Check every occurrence because a literal alias applies throughout a turn.
const familyName =
  /^[王李张刘陈杨黄赵吴周徐孙马朱胡郭何林高罗郑梁谢宋唐许韩冯邓曹彭曾萧田董潘袁蔡蒋余于杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦傅方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严武戴莫孔向汤常兰阎肖赖易文洪乔温葛鲁邢成安][\u3400-\u9fff]{2}$/u;
export function plausibleName(text, heard, term) {
  if (
    !familyName.test(term) ||
    heard.length !== term.length ||
    heard[0] !== term[0] ||
    (heard[1] !== term[1] && heard[2] !== term[2])
  )
    return false;
  const body = plainWords(text);
  let found = false;
  for (let i = body.indexOf(heard); i !== -1; i = body.indexOf(heard, i + 1)) {
    const left = body.slice(Math.max(0, i - 10), i),
      right = body.slice(i + heard.length, i + heard.length + 10);
    const title = /^\s*(教授|老师|同学|博士|先生|女士|主任|医生|同事|经理|律师|总监|院士|校长|导师)/u.test(
      right,
    );
    const lead =
      /(请问|请|联系|转交给|发给|通知|询问|叫|转告|找|交给|麻烦|邀请|感谢|谢谢|咨询|问问)\s*$/u.test(left);
    const tail =
      /^(?:$|[^\p{Script=Han}]|使用|用|帮|看看|看|核对|复查|检查|明天|今天|参加|确认|回复|一起|处理|再|跟|和|与|的|给|在|开会|负责|审阅|提交|发|来|说|去|把|讲|做|回|读|到|最新|审核|安排)/u.test(
        right,
      );
    if (!title && !(lead && tail)) return false;
    found = true;
  }
  return found;
}
