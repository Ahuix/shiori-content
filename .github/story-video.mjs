// A short vertical video (1080×1920) of a story's opening for YouTube Shorts, TikTok, Bilibili and
// Xiaohongshu: a title card, the first sentences of episode 1 with furigana, each word lighting
// up with the recorded voice, the translation underneath, and an end card saying where to read it.
// One video per language of the translation (en, zh).
//
//   node story-video.mjs <story-id> <out-dir> [site-root]
//
// Reads the published site (content/, audio/, sound/) from site-root (default: the current
// directory). Needs ffmpeg, Playwright's Chromium and Noto CJK fonts. Runs in the content repo's
// "Story video" workflow. Source: scripts/mirror/ in Ahuix/shiori.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const [storyId, outDir, siteArg] = process.argv.slice(2);
if (!storyId || !outDir) {
  console.log('usage: node story-video.mjs <story-id> <out-dir> [site-root]');
  process.exit(1);
}
const site = path.resolve(siteArg || '.');
const read = (p) => JSON.parse(fs.readFileSync(path.join(site, p), 'utf8'));
const index = read('content/index.json');
const story = index.stories.find((s) => s.id === storyId);
if (!story) throw new Error(`no story ${storyId}`);
const ep = read(`content/episodes/${storyId}/1.json`);
const clips = read('audio/index.json').clips;
fs.mkdirSync(outDir, { recursive: true });
const work = fs.mkdtempSync(path.join(path.resolve(outDir), '.work-'));

const TIERS = {
  1: { en: 'Beginner', zh: '入门', jlpt: 'N5' },
  2: { en: 'Elementary', zh: '初级', jlpt: 'N4' },
  3: { en: 'Intermediate', zh: '中级', jlpt: 'N3' },
  4: { en: 'Upper intermediate', zh: '中高级', jlpt: 'N2' },
  5: { en: 'Advanced', zh: '高级', jlpt: 'N1' },
};
const TITLE = 3.2; // title card, seconds
const END = 4.6; // end card
const LEAD = 0.3; // sentence shown before its voice starts
const HOLD = 0.8; // and after it ends
const FPS = 30;

// the opening sentences, about 30 seconds of voice (3 to 8 sentences)
const sentences = [];
let voice = 0;
for (const s of ep.paragraphs.flat()) {
  const c = clips[s.say];
  if (!c) continue;
  if (sentences.length >= 3 && (voice + c[2] > 32 || sentences.length >= 8)) break;
  sentences.push({ s, clip: c });
  voice += c[2];
}
if (!sentences.length) throw new Error('no recorded sentences');

// timeline of visual states: [state, seconds]
const states = [];
states.push([{ scene: 'title' }, TITLE]);
for (let i = 0; i < sentences.length; i++) {
  const { clip } = sentences[i];
  const dur = clip[2];
  const offs = clip[3] && clip[3].length === sentences[i].s.t.length ? clip[3].map((ms) => ms / 1000) : null;
  states.push([{ scene: 's', i, w: -1 }, LEAD]);
  if (offs) {
    for (let w = 0; w < offs.length; w++) {
      const end = w + 1 < offs.length ? offs[w + 1] : dur;
      if (end - offs[w] > 0.001) states.push([{ scene: 's', i, w }, end - offs[w]]);
    }
  } else states.push([{ scene: 's', i, w: -2 }, dur]);
  states.push([{ scene: 's', i, w: 99 }, HOLD]);
}
states.push([{ scene: 'end' }, END]);
const total = states.reduce((a, [, d]) => a + d, 0);

const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ruby = (f) =>
  f.replace(/([^[\]]+?)\[([^\]]+)\]|([^[]+)/g, (m, b, r, plain) => {
    if (plain !== undefined) return esc(plain);
    // kana before the kanji stay outside the ruby
    const k = b.match(/^(.*?)([\u3400-\u9fff々〆ヶ]+)$/);
    return k ? `${esc(k[1])}<ruby>${esc(k[2])}<rt>${esc(r)}</rt></ruby>` : `<ruby>${esc(b)}<rt>${esc(r)}</rt></ruby>`;
  });
const hue = story.hue;
const domain = process.env.SITE_DOMAIN || 'www.shiori-stories.com';
const short = domain.replace(/^www\./, '');
const iconFile = path.join(site, 'icons', 'icon-512.png');
// the voices' terms ask for a credit: every voice in the story's cast
const creditsFile = path.join(site, '.github', 'voice-credits.json');
const creditOf = fs.existsSync(creditsFile) ? JSON.parse(fs.readFileSync(creditsFile, 'utf8')) : {};
const cast = story.voices ? [story.voices.narrator, ...Object.values(story.voices.cast || {})] : [];
const voiceCredits = [...new Set(cast.map((v) => creditOf[v]).filter(Boolean))];
const icon = fs.existsSync(iconFile) ? `data:image/png;base64,${fs.readFileSync(iconFile).toString('base64')}` : null;
const tier = TIERS[story.tier];

function page(lang) {
  const zh = lang === 'zh';
  const data = {
    lang,
    title: { ja: ruby(story.title.ja), tr: esc(story.title[lang]) },
    motif: esc(story.motif),
    level: zh ? `JLPT ${tier.jlpt} · ${tier.zh}` : `JLPT ${tier.jlpt} · ${tier.en}`,
    sentences: sentences.map(({ s }) => ({
      toks: s.t.map((t) => ruby(t.f)),
      tr: esc(s.tr[lang]),
    })),
  };
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px;height:1920px;overflow:hidden}
body{font-family:'Noto Sans CJK SC','Noto Sans CJK JP',sans-serif;background:#F1F3EE;color:#1D2B3A}
[lang=ja]{font-family:'Noto Serif CJK JP',serif}
.scene{position:absolute;inset:0;display:none}
.on{display:block}
.title{background:linear-gradient(165deg,hsl(${hue} 36% 40%),hsl(${hue} 42% 22%));color:#fff}
.ribbon{position:absolute;right:120px;top:0;width:54px;height:190px;background:#8E2A3B;clip-path:polygon(0 0,100% 0,100% 100%,50% 82%,0 100%)}
.kicker{position:absolute;left:96px;top:300px;font-size:44px;letter-spacing:.04em;color:rgba(255,255,255,.85)}
.motif{position:absolute;left:0;right:0;top:430px;text-align:center;font-size:400px;line-height:1;color:rgba(255,255,255,.95)}
.tj{position:absolute;left:80px;right:80px;top:930px;text-align:center;font-size:92px;font-weight:700;line-height:1.5}
.tj rt{font-size:34px;font-weight:400}
.tt{position:absolute;left:80px;right:80px;top:1130px;text-align:center;font-size:50px;color:rgba(255,255,255,.88)}
.lv{position:absolute;left:0;right:0;top:1250px;text-align:center}
.lv span{display:inline-block;border:2px solid rgba(255,255,255,.6);border-radius:999px;padding:8px 30px;font-size:38px}
.bar{position:absolute;left:0;right:0;top:0;height:250px;background:linear-gradient(165deg,hsl(${hue} 36% 40%),hsl(${hue} 42% 24%));color:#fff}
.bar .m{position:absolute;left:80px;top:78px;width:120px;height:150px;border-radius:10px;background:rgba(255,255,255,.14);font-size:84px;display:flex;align-items:flex-end;justify-content:center;padding-bottom:12px}
.bar .n{position:absolute;left:232px;top:92px;right:80px;font-size:52px;font-weight:700;white-space:nowrap;overflow:hidden}
.bar .n rt{font-size:20px;font-weight:400}
.bar .l{position:absolute;left:234px;top:172px;font-size:32px;color:rgba(255,255,255,.8)}
.sent{position:absolute;left:84px;right:110px;top:520px;font-size:78px;line-height:2.05}
.sent rt{font-size:30px;color:#6B7680}
.tok{color:#A5ADB3;border-radius:10px;padding:0 2px;transition:none}
.tok.done{color:#1D2B3A}
.tok.now{color:#1D2B3A;background:#EEDDA8}
.tr{position:absolute;left:90px;right:150px;font-size:46px;line-height:1.45;color:#4B5866}
.prog{position:absolute;left:84px;top:330px;display:flex;gap:14px}
.prog i{width:22px;height:22px;border-radius:50%;border:3px solid #B9C1C6}
.prog i.d{background:#8E2A3B;border-color:#8E2A3B}
.end{background:#1D2B3A;color:#F1F3EE}
.end .icon{position:absolute;left:390px;top:330px;width:300px;height:300px;border-radius:66px;box-shadow:0 0 0 3px rgba(255,255,255,.14)}
.end h1{position:absolute;left:70px;right:70px;top:720px;text-align:center;font-size:76px;line-height:1.3}
.end .sub{position:absolute;left:70px;right:70px;top:930px;text-align:center;font-size:44px;color:#C9D0D7;line-height:1.5}
.end .how{position:absolute;left:110px;right:110px;top:1110px;font-size:44px;line-height:1.4;text-align:center}
.end .how b{display:block;color:#F6E7B8;font-size:36px;margin-top:26px}
.end .week{position:absolute;left:0;right:0;top:1480px;text-align:center;font-size:40px;color:#F6E7B8}
.end .credit{position:absolute;left:90px;right:90px;top:1600px;text-align:center;font-size:26px;line-height:1.5;color:#8D99A6}
</style></head><body>
<div class="scene title" id="title"><div class="ribbon"></div>
  <div class="kicker">${zh ? '日语分级故事 · 边听边读' : 'A Japanese story at your level'}</div>
  <div class="motif" lang="ja">${data.motif}</div>
  <div class="tj" lang="ja">${data.title.ja}</div>
  <div class="tt">${data.title.tr}</div>
  <div class="lv"><span>${data.level}</span></div></div>
<div class="scene" id="s"><div class="bar"><div class="m" lang="ja">${data.motif}</div><div class="n" lang="ja">${data.title.ja}</div><div class="l">${data.level}</div></div>
  <div class="prog" id="prog"></div>
  <div class="sent" lang="ja" id="sent"></div><div class="tr" id="tr"></div></div>
<div class="scene end" id="end">${icon ? `<img class="icon" src="${icon}">` : ''}
  <h1>${zh ? '完整故事在<br>Shiori 栞 免费读' : 'Read the whole story<br>free in Shiori 栞'}</h1>
  <div class="sub">${zh ? '每一句都有配音 · 点单词看读音和意思' : 'Every sentence read aloud<br>Tap any word for its meaning'}</div>
  <div class="how">${
    zh
      ? `<b>iPhone</b>App Store 搜索「Shiori 栞」<b>安卓 · 网页</b>${short}`
      : `<b>iPhone</b>App Store: Shiori Japanese Stories<b>Android · Web</b>${short}`
  }</div>
  <div class="week">${zh ? '免费 · 无广告 · 每周一个新故事' : 'Free · no ads · a new story every week'}</div>
  ${voiceCredits.length ? `<div class="credit">${zh ? '配音' : 'Voices'}: ${voiceCredits.map((c) => `<span style="white-space:nowrap">${esc(c)}</span>`).join(' · ')}</div>` : ''}</div>
<script>
const D = ${JSON.stringify(data)};
function show(st) {
  for (const id of ['title', 's', 'end']) document.getElementById(id).classList.toggle('on', id === st.scene);
  if (st.scene !== 's') return;
  const S = D.sentences[st.i];
  const sent = document.getElementById('sent');
  sent.innerHTML = S.toks.map((t, k) => {
    const cls = st.w === 99 || st.w === -2 || k < st.w ? 'tok done' : k === st.w ? 'tok now' : 'tok';
    return '<span class="' + cls + '">' + t + '</span>';
  }).join('');
  // smaller type for long sentences
  let size = 78;
  sent.style.fontSize = size + 'px';
  while (sent.scrollHeight > 760 && size > 50) { size -= 4; sent.style.fontSize = size + 'px'; }
  const tr = document.getElementById('tr');
  tr.innerHTML = S.tr;
  // the block sits in the middle of the space the apps leave clear (their buttons cover the bottom)
  const h = sent.scrollHeight + 40 + tr.scrollHeight;
  const top = Math.round(430 + Math.max(0, (1020 - h) / 2));
  sent.style.top = top + 'px';
  tr.style.top = (top + sent.scrollHeight + 40) + 'px';
  document.getElementById('prog').style.top = (top - 90) + 'px';
  tr.style.visibility = st.w === -1 ? 'hidden' : 'visible';
  document.getElementById('prog').innerHTML = D.sentences.map((_, k) => '<i class="' + (k <= st.i ? 'd' : '') + '"></i>').join('');
}
</script></body></html>`;
}

const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });

// the voice track: silence, each clip, silence; then the story's music underneath
function audio() {
  const parts = [];
  const sil = (sec, name) => {
    const p = path.join(work, name);
    ff(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', sec.toFixed(3), '-c:a', 'pcm_s16le', p]);
    return p;
  };
  parts.push(sil(TITLE + LEAD, 'a-start.wav'));
  sentences.forEach(({ clip }, i) => {
    const p = path.join(work, `a-${i}.wav`);
    ff(['-ss', String(clip[1]), '-t', String(clip[2]), '-i', path.join(site, 'audio', `${clip[0]}.mp3`), '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', p]);
    parts.push(p);
    parts.push(sil(i + 1 < sentences.length ? HOLD + LEAD : HOLD + END, `a-gap-${i}.wav`));
  });
  const list = path.join(work, 'audio.txt');
  fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
  const voiceTrack = path.join(work, 'voice.wav');
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'pcm_s16le', voiceTrack]);
  const music = story.sound?.music && path.join(site, 'sound', `${story.sound.music}.mp3`);
  const mixed = path.join(work, 'mix.m4a');
  if (music && fs.existsSync(music)) {
    ff([
      '-i', voiceTrack, '-stream_loop', '-1', '-i', music,
      '-filter_complex',
      `[1:a]volume=0.16,afade=t=in:d=1.2,afade=t=out:st=${(total - 2).toFixed(2)}:d=2[m];[0:a][m]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-15:TP=-1.5:LRA=11[a]`,
      '-map', '[a]', '-t', total.toFixed(3), '-c:a', 'aac', '-b:a', '160k', mixed,
    ]);
  } else ff(['-i', voiceTrack, '-af', 'loudnorm=I=-15:TP=-1.5:LRA=11', '-t', total.toFixed(3), '-c:a', 'aac', '-b:a', '160k', mixed]);
  return mixed;
}

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const sound = audio();
for (const lang of ['en', 'zh']) {
  // a fresh tab each time: setContent on the same tab keeps the old page's script variables
  const tab = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  await tab.setContent(page(lang), { waitUntil: 'load' });
  await tab.evaluate(() => document.fonts.ready);
  const lines = [];
  for (let k = 0; k < states.length; k++) {
    const [st, dur] = states[k];
    await tab.evaluate((s) => show(s), st);
    const f = path.join(work, `${lang}-${String(k).padStart(4, '0')}.jpg`);
    await tab.screenshot({ path: f, type: 'jpeg', quality: 90 });
    lines.push(`file '${f}'`, `duration ${dur.toFixed(4)}`);
  }
  lines.push(lines[lines.length - 2]); // the concat demuxer needs the last file again
  const list = path.join(work, `${lang}.txt`);
  fs.writeFileSync(list, lines.join('\n'));
  const out = path.join(outDir, `${storyId}-${lang}.mp4`);
  ff([
    '-f', 'concat', '-safe', '0', '-i', list, '-i', sound,
    '-vf', `fps=${FPS},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-c:a', 'copy', '-shortest', '-movflags', '+faststart', out,
  ]);
  console.log(`${out}: ${total.toFixed(1)} s, ${sentences.length} sentences`);
  await tab.close();
}
await browser.close();
fs.rmSync(work, { recursive: true, force: true });

// a caption to paste with each video
const plainJa = story.title.ja.replace(/\[[^\]]*\]/g, '');
const jlpt = tier.jlpt;
const captions = {
  en: [
    `${plainJa} (${story.title.en}) · a JLPT ${jlpt} Japanese story`,
    '',
    story.summary.en,
    '',
    'Read the whole story free in Shiori 栞: every sentence read aloud, tap any word for its reading and meaning. A new story every week, no ads.',
    `iPhone: search "Shiori Japanese Stories" on the App Store · Android and web: https://${domain}/stories/${storyId}.html`,
    '',
    ...(voiceCredits.length ? [`Voices: ${voiceCredits.join(', ')}`, ''] : []),
    `#learnjapanese #japanese #日本語 #JLPT #JLPT${jlpt} #japanesereading #gradedreader #studyjapanese`,
  ],
  zh: [
    `《${plainJa}》${story.title.zh} · JLPT ${jlpt} 日语分级故事`,
    '',
    story.summary.zh,
    '',
    '完整故事在 Shiori 栞 免费读：每一句都有配音，点单词就能看读音和意思。每周更新一个新故事，没有广告。',
    `iPhone：App Store 搜索「Shiori 栞」　安卓和网页：${domain}`,
    '',
    ...(voiceCredits.length ? [`配音：${voiceCredits.join('、')}`, ''] : []),
    `#日语学习 #学日语 #日语 #日语阅读 #JLPT #${jlpt} #日语听力`,
  ],
};
for (const [lang, lines] of Object.entries(captions)) {
  fs.writeFileSync(path.join(outDir, `${storyId}-${lang}.txt`), lines.join('\n') + '\n');
}
