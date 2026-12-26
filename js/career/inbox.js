// Spikeline career: news feed / inbox. Short story lines that make the season readable.
import { nextId } from './state.js';

export const NEWS_KEEP = 80;

/** Add a news item. kind: result|trade|injury|offer|sponsor|award|board|draft|signing|retire|story|league|playoffs */
export function addNews(c, kind, text, tone = 'info', teamIds = [], extra) {
  const item = { id: nextId(c, 'n'), season: c.season, week: c.week, kind, text, tone, teamIds };
  if (extra && extra.user) item.user = true;
  else if (extra) item.extra = extra;
  c.news.push(item);
  if (c.news.length > NEWS_KEEP) c.news.splice(0, c.news.length - NEWS_KEEP);
  return item;
}

/** Newest first. */
export function getNews(c, limit = 30) {
  return c.news.slice(-Math.max(1, limit)).reverse().map((n) => ({ ...n, teamIds: [...n.teamIds] }));
}

/** News that involves the user (their team or their player). */
export function userNews(c, limit = 8) {
  const out = [];
  for (let i = c.news.length - 1; i >= 0 && out.length < limit; i--) {
    const n = c.news[i];
    if (n.user || n.teamIds.includes(c.userTeamId)) out.push(n);
  }
  return out;
}
