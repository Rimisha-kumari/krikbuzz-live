import { GoogleGenAI } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY;
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

const BLOCKED_WORDS = ['abuse', 'idiot', 'stupid', 'hate', 'slur', 'trash', 'scam'];

export async function moderateChat(text) {
  const lower = text.toLowerCase();
  if (BLOCKED_WORDS.some(w => lower.includes(w))) {
    return { allowed: false, reason: 'Message violates community guidelines.' };
  }
  if (!ai) return { allowed: true };

  try {
    const res = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `Classify this live cricket fan chat message. Reply ONLY with "ALLOW" or "BLOCK" (block hate speech, harassment, abuse, or slurs).\nMessage: "${text}"`
    });
    const decision = (res.text || 'ALLOW').trim().toUpperCase();
    return { allowed: !decision.includes('BLOCK'), reason: 'Flagged by AI moderation.' };
  } catch {
    return { allowed: true };
  }
}

export async function generateCommentary(ball) {
  const fallback = ball.is_wicket
    ? `OUT! ${ball.bowler} strikes, removing ${ball.batter} (${ball.wicket_type || 'caught'}).`
    : ball.runs === 6
      ? `SIX! Massive strike by ${ball.batter} off ${ball.bowler}.`
      : ball.runs === 4
        ? `FOUR! ${ball.batter} finds the gap off ${ball.bowler}.`
        : `${ball.batter} takes ${ball.runs} run(s) off ${ball.bowler}.`;

  if (!ai) return fallback;

  try {
    const prompt = `Write ONE energetic cricket commentary line (max 18 words) using ONLY this ball data. Do not invent player stats or scores.\nData: Over ${ball.over_num}.${ball.ball_in_over}, Batter: ${ball.batter}, Bowler: ${ball.bowler}, Runs: ${ball.runs}, Wicket: ${ball.is_wicket ? 'YES' : 'NO'}, Extra: ${ball.extra_type || 'none'}.`;
    const res = await ai.models.generateContent({ model: 'gemini-2.5-flash', contents: prompt });
    return (res.text || fallback).trim().replace(/^"|"$/g, '');
  } catch {
    return fallback;
  }
}

export async function askMatchAI(question, scorecard) {
  // Grounded context computed strictly from DB
  const statsJson = JSON.stringify({
    teams: `${scorecard.teamA} vs ${scorecard.teamB}`,
    innings: scorecard.innings,
    score: `${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs`,
    runRate: scorecard.runRate,
    batters: scorecard.batters,
    bowlers: scorecard.bowlers
  });

  if (!ai) {
    const entries = Object.entries(scorecard.batters).sort((a, b) => b[1].runs - a[1].runs);
    if (question.toLowerCase().includes('top scorer') && entries.length) {
      return `The top scorer is ${entries[0][0]} with ${entries[0][1].runs} runs off ${entries[0][1].balls} balls.`;
    }
    return `Current score is ${scorecard.runs}/${scorecard.wickets} (${scorecard.overs} overs, RR ${scorecard.runRate}).`;
  }

  try {
    const prompt = `You are a strict cricket stats assistant. Answer ONLY using the JSON data below.
If the data does not contain the answer, reply: "I cannot answer that from the current match data."
Never invent numbers, history, or weather.

DATA: ${statsJson}
QUESTION: ${question}`;
    const res = await ai.models.generateContent({ model: 'gemini-2.5-flash', contents: prompt });
    return (res.text || 'I cannot answer that from the current match data.').trim();
  } catch {
    return 'AI service is temporarily unavailable.';
  }
}