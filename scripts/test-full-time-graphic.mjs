import assert from 'node:assert/strict';
import { renderMatchGraphic } from '../dist/social/graphics.js';

const match = { fixtureId: 7, homeTeam: 'Home', awayTeam: 'Away', home: 1, away: 1, status: 'FT', finished: true, scoreAvailable: true, competition: 'Premier League' };
const base = await renderMatchGraphic(match, 'score');
const withUnrelatedPhotos = await renderMatchGraphic(match, 'score', undefined, [], Buffer.from('archive image'), 'Player photo: API-Football', Buffer.from('small portrait'));
assert.deepEqual(withUnrelatedPhotos, base, 'full-time graphic must not contain a player portrait, archive image, or photo credit');
console.log('Full-time graphic uses the image-free match design');
