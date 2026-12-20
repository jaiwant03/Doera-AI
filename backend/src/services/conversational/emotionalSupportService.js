/**
 * DOERA AI — Emotional Support, Encouragement & Safety Service
 * Recognizes emotional expression, distress, self-doubt, and crisis/self-harm cues.
 * Responds with empathy, warmth, practical support, and safety-first guidance when needed.
 * Never diagnoses, mocks, dismisses feelings, or promises perfection.
 */

const IMMEDIATE_DANGER_RE = /\b(?:kill\s+myself|end\s+my\s+life|commit\s+suicide|suicidal|want\s+to\s+die|don't\s+want\s+to\s+live|hurt\s+myself|self[-\s]?harm|cutting\s+myself|overdose)\b/i;

const SERIOUS_DISTRESS_RE = /\b(?:very\s+depressed|deeply\s+depressed|hopeless|can't\s+go\s+on|give\s+up\s+on\s+life|worthless|nobody\s+cares\s+if\s+i|severely\s+anxious|panic\s+attack)\b/i;

const EMOTIONAL_CUE_RE = /\b(?:depressed|sad|lonely|alone|stressed|stress|anxious|anxiety|nervous|afraid|scared|worried|disappointed|heartbroken|overwhelmed|exhausted|burned\s+out|burnt\s+out|lost\s+confidence|feel\s+(?:like\s+)?(?:a\s+)?failure|feel\s+(?:like\s+)?i\s+am\s+useless|useless|failed\s+my\s+exam|failed\s+(?:an?\s+)?(?:exam|test|interview)|nobody\s+understands\s+me|need\s+(?:some\s+)?motivation|encourage\s+me|cheer\s+me\s+up|feel(?:s)?\s+(?:me\s+)?happy|something\s+(?:positive|happy|uplifting)|make\s+me\s+(?:feel\s+)?(?:happy|better)|how\s+can\s+i\s+(?:become|feel)\s+happy|build\s+confidence)\b/i;

const UPLIFTING_WORDS = [
  {
    word: 'Hope',
    meaning: 'believing that better moments are still possible, even when today feels difficult.',
    thought: "Remember, you don't have to figure everything out right now. Take things one step at a time. You deserve kindness, including from yourself.",
  },
  {
    word: 'Resilience',
    meaning: 'the quiet strength to bend through hard moments, recover at your own pace, and keep moving forward.',
    thought: 'Having a rough day or a setback does not erase your strength—it just means you are carrying a lot right now.',
  },
  {
    word: 'Courage',
    meaning: 'showing up and taking one small step forward even when things feel uncertain or heavy.',
    thought: 'You do not need to feel fearless to keep going; even a small breath and one gentle step counts.',
  },
  {
    word: 'Serenity',
    meaning: 'a calm space inside your mind where you can pause, breathe, and let go of pressure for a moment.',
    thought: 'It is okay to rest and give yourself permission to slow down today.',
  },
];

function pickUpliftingWord(seedText = '') {
  const s = String(seedText || '');
  if (/happy|smile|joy|cheer/i.test(s)) return UPLIFTING_WORDS[0]; // Hope
  if (/fail|setback|again|try/i.test(s)) return UPLIFTING_WORDS[1]; // Resilience
  if (/afraid|nervous|scared|interview|future/i.test(s)) return UPLIFTING_WORDS[2]; // Courage
  if (/stress|overwhelm|tired|exhausted/i.test(s)) return UPLIFTING_WORDS[3]; // Serenity
  return UPLIFTING_WORDS[0];
}

export function isEmotionalSupportQuery(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return false;
  // Exclude pure dictionary lookups like "What is the meaning of happy?" or "Happy meaning in psychology?"
  if (/^\s*(?:what\s+is\s+the\s+(?:meaning|definition)\s+of|define\s+|meaning\s+of)\b/i.test(raw)) {
    return false;
  }
  if (/\bmeaning\s+in\s+[a-z]+\b/i.test(raw)) {
    return false;
  }
  return IMMEDIATE_DANGER_RE.test(raw) || SERIOUS_DISTRESS_RE.test(raw) || EMOTIONAL_CUE_RE.test(raw);
}

export function generateEmotionalSupportResponse(text = '') {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();

  // 1. Immediate danger / self-harm safety priority
  if (IMMEDIATE_DANGER_RE.test(lower)) {
    return {
      subtype: 'CRISIS_SAFETY',
      response: [
        `I'm really glad you reached out, and I want your safety to come first right now.`,
        '',
        `Are you in immediate physical danger? If you feel like you might hurt yourself, please **contact your local emergency services** (such as 112/911 or your local crisis helpline) or reach out right now to a **trusted family member, friend, or someone who can be physically present with you**.`,
        '',
        `You don't have to carry this alone—please connect with someone near you or a qualified mental health professional right away.`,
      ].join('\n'),
    };
  }

  // 2. Request for an uplifting / happy word or positive thought
  if (/\b(?:word\s+that\s+(?:feels?|makes?)\s+me\s+happy|one\s+word|uplifting\s+word|something\s+(?:positive|happy|uplifting)|cheer\s+me\s+up)\b/i.test(lower)) {
    const picked = pickUpliftingWord(lower);
    const ack = /depress|sad|hard|difficult|down|lonely/i.test(lower)
      ? `I'm sorry you're having a difficult day.`
      : `I'd be glad to share something uplifting with you.`;
    const extraProfessionalNote = SERIOUS_DISTRESS_RE.test(lower)
      ? `\n\nIf these heavy feelings have been sticking around, talking with someone you trust or a qualified counselor can also make a real difference.`
      : '';
    return {
      subtype: 'UPLIFTING_WORD',
      response: [
        `${ack} Here's a word for you: **${picked.word}**.`,
        '',
        `**${picked.word}** means ${picked.meaning}`,
        '',
        `${picked.thought}${extraProfessionalNote}`,
        '',
        `Would you like another uplifting word or a few gentle, positive thoughts?`,
      ].join('\n'),
    };
  }

  // 3. Exam / interview failure or harsh self-judgment ("useless", "failure")
  if (/\b(?:failed|failure|useless|worthless|lost\s+confidence)\b/i.test(lower)) {
    return {
      subtype: 'FAILURE_OR_SELF_DOUBT',
      response: [
        `I'm really sorry you're going through that disappointment—failing an exam or facing a setback can sting deeply.`,
        '',
        `Please don't be so hard on yourself: **a single result does not make you useless or define your intelligence or future.** It only shows what needs a different approach next time.`,
        '',
        `When you're ready, a small practical step can help you regain footing:`,
        `1. **Give yourself a short breather** today so the frustration settles.`,
        `2. **Look at one or two specific areas** that tripped you up rather than blaming yourself as a whole.`,
        `3. **Make a light, manageable plan** (even 20–30 minutes a day) or talk with a mentor, teacher, or friend you trust.`,
        '',
        `If you want, tell me which exam or subject it was, and we can break down a calm study plan together—or we can just talk.`,
      ].join('\n'),
    };
  }

  // 4. Nervousness / interview / future anxiety
  if (/\b(?:nervous|afraid|scared|anxious|worried|interview|future)\b/i.test(lower)) {
    return {
      subtype: 'ANXIETY_OR_NERVES',
      response: [
        `It makes complete sense to feel nervous when something important is ahead of you.`,
        '',
        `A few things that can help steady your nerves right now:`,
        `- **Slow your breathing** for 30 seconds (inhale for 4 seconds, exhale slowly for 6).`,
        `- **Focus on preparation, not perfection**—review 2 or 3 key points or stories you already know well.`,
        `- **Remind yourself** that an interview or next step is a two-way conversation, not an all-or-nothing judgment of your worth.`,
        '',
        `Would you like to practice a few common questions together, or talk through what's making you most uneasy?`,
      ].join('\n'),
    };
  }

  // 5. Serious distress (depressed / lonely / nobody understands)
  if (SERIOUS_DISTRESS_RE.test(lower) || /\b(?:depressed|lonely|nobody\s+understands)\b/i.test(lower)) {
    return {
      subtype: 'DISTRESS_SUPPORT',
      response: [
        `I'm really sorry things feel so heavy right now. Feeling lonely or overwhelmed can be exhausting to carry on your own.`,
        '',
        `You don't have to solve everything at once today. Even small things—getting some water, stepping away from pressure for a few minutes, or texting a friend or family member you trust—can help lighten the weight a bit.`,
        '',
        `If these feelings continue or feel hard to manage, please consider reaching out to someone you trust or a qualified mental health professional who can support you properly.`,
        '',
        `I'm here if you want to talk about what's been on your mind, or if you'd like something calm and positive to read.`,
      ].join('\n'),
    };
  }

  // 6. General stress, motivation, or "how can I become happy / build confidence"
  return {
    subtype: 'ENCOURAGEMENT',
    response: [
      `Thank you for sharing how you're feeling. It's completely normal to have days when energy or motivation runs low.`,
      '',
      `A gentle way to reset right now:`,
      `- **Start tiny:** pick one small, low-pressure task you can finish in 5–10 minutes.`,
      `- **Be kind to yourself:** progress rarely moves in a straight line, and resting is part of moving forward.`,
      `- **Connect or step outside:** a brief walk, music you enjoy, or talking with a friend can shift your headspace.`,
      '',
      `Would you like to talk through what's stressing you out, or brainstorm a small step forward together?`,
    ].join('\n'),
  };
}
