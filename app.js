/* ============================================================
   Claude Flashlearning — All JavaScript
   ============================================================ */

// ===== 1. CONSTANTS =====
const STORAGE_KEY = 'flashcardApp';
const BACKUP_KEY = 'flashcardApp_backup';
const APP_VERSION = 1;
const MS_PER_DAY = 86400000;
const MS_PER_MIN = 60000;

// ===== 2. ID GENERATION =====
const IdGen = {
  _rand: () => Math.random().toString(36).substring(2, 8),

  deckId() {
    return 'd_' + Date.now().toString(36) + '_' + this._rand();
  },

  cardId() {
    return 'c_' + Date.now().toString(36) + '_' + this._rand();
  }
};

// ===== 3. STORE — localStorage persistence =====
const Store = {
  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (data && typeof data === 'object' && data.version) {
        return data;
      }
      // Corrupted — try backup
      console.warn('Primary storage corrupted, trying backup');
      return this._loadBackup();
    } catch (e) {
      console.error('Failed to load storage:', e);
      return this._loadBackup();
    }
  },

  _loadBackup() {
    try {
      const raw = localStorage.getItem(BACKUP_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (data && typeof data === 'object' && data.version) return data;
    } catch (_) { /* ignore */ }
    return null;
  },

  save(data) {
    try {
      const json = JSON.stringify(data);
      localStorage.setItem(STORAGE_KEY, json);
      // Keep a backup copy
      try { localStorage.setItem(BACKUP_KEY, json); } catch (_) { /* best effort */ }
    } catch (e) {
      if (e.name === 'QuotaExceededError' || e.code === 22) {
        Store._handleQuotaError();
      } else {
        throw e;
      }
    }
  },

  init() {
    const existing = this.load();
    if (existing) return existing;
    // Fresh start
    const defaultState = {
      version: APP_VERSION,
      decks: [],
      cards: {},
      stats: {
        totalReviews: 0,
        currentStreak: 0,
        longestStreak: 0,
        lastStudyDate: null,
        dailyLogs: {}
      },
      settings: {
        theme: 'light',
        newCardsPerDay: 20,
        reviewsPerDay: 100
      }
    };
    this.save(defaultState);
    return defaultState;
  },

  exportJSON(state) {
    return JSON.stringify(state, null, 2);
  },

  exportCSV(state, deckId) {
    const deck = state.decks.find(d => d.id === deckId);
    if (!deck) return '';
    const lines = ['"front","back"'];
    for (const cid of deck.cardIds) {
      const card = state.cards[cid];
      if (card) {
        const front = card.front.replace(/"/g, '""');
        const back = card.back.replace(/"/g, '""');
        lines.push(`"${front}","${back}"`);
      }
    }
    return lines.join('\n');
  },

  importJSON(state, jsonText) {
    let data;
    try {
      data = JSON.parse(jsonText);
    } catch (e) {
      return { success: false, error: 'Invalid JSON format: ' + e.message };
    }
    if (!data || typeof data !== 'object') {
      return { success: false, error: 'JSON must contain an object' };
    }
    // Import decks and cards
    if (Array.isArray(data.decks)) {
      for (const d of data.decks) {
        if (!d.name) {
          return { success: false, error: 'Each deck must have a "name" field' };
        }
        const existingIdx = state.decks.findIndex(e => e.id === d.id);
        const deck = {
          id: d.id || IdGen.deckId(),
          name: d.name,
          description: d.description || '',
          createdAt: d.createdAt || Date.now(),
          updatedAt: Date.now(),
          cardIds: []
        };
        if (existingIdx >= 0) {
          state.decks[existingIdx] = deck;
        } else {
          state.decks.push(deck);
        }
        // Import cards for this deck
        if (Array.isArray(d.cards)) {
          for (const c of d.cards) {
            if (!c.front || !c.back) {
              return { success: false, error: 'Each card must have "front" and "back" fields' };
            }
            const cardId = c.id || IdGen.cardId();
            state.cards[cardId] = {
              id: cardId,
              deckId: deck.id,
              front: c.front,
              back: c.back,
              createdAt: c.createdAt || Date.now(),
              sm2: c.sm2 || {
                easinessFactor: 2.5,
                interval: 0,
                repetitions: 0,
                nextReview: Date.now(),
                lastReview: null,
                quality: null
              }
            };
            deck.cardIds.push(cardId);
          }
        }
      }
    }
    if (data.settings) {
      Object.assign(state.settings, data.settings);
    }
    return { success: true };
  },

  importCSV(state, text, deckId) {
    const deck = state.decks.find(d => d.id === deckId);
    if (!deck) return { success: false, error: 'Deck not found' };

    const lines = text.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) {
      return { success: false, error: 'CSV must have a header row and at least one data row' };
    }

    let imported = 0;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      // Parse CSV line (simple: split by comma respecting quotes)
      const parts = this._parseCSVLine(line);
      if (parts.length < 2) continue;
      const front = parts[0].trim();
      const back = parts[1].trim();
      if (!front || !back) continue;

      const cardId = IdGen.cardId();
      state.cards[cardId] = {
        id: cardId,
        deckId: deck.id,
        front,
        back,
        createdAt: Date.now(),
        sm2: {
          easinessFactor: 2.5,
          interval: 0,
          repetitions: 0,
          nextReview: Date.now(),
          lastReview: null,
          quality: null
        }
      };
      deck.cardIds.push(cardId);
      imported++;
    }
    deck.updatedAt = Date.now();
    return { success: true, count: imported };
  },

  _parseCSVLine(line) {
    const parts = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        parts.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    parts.push(current);
    return parts;
  },

  getStorageUsage() {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const val = localStorage.getItem(key);
      total += (key ? key.length : 0) + (val ? val.length : 0);
    }
    return total;
  },

  _handleQuotaError() {
    const modal = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const body = document.getElementById('modal-body');
    title.textContent = '⚠️ Storage Full';
    body.innerHTML = `
      <p style="margin-bottom:16px;color:var(--text-secondary);">
        Your browser's local storage is full. Please export your data and reset, or delete some decks.
      </p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-primary" data-action="export-all">Export All Data</button>
        <button class="btn btn-danger" onclick="document.getElementById('modal-overlay').classList.add('hidden')">Close</button>
      </div>
    `;
    modal.classList.remove('hidden');
  }
};

// ===== 4. SM-2 SPACED REPETITION ALGORITHM =====
const SM2 = {
  /**
   * Apply SM-2 algorithm given a quality rating (0-5).
   * Mutates card.sm2 in place.
   */
  apply(card, quality) {
    const q = Math.max(0, Math.min(5, Math.round(quality)));
    const sm2 = card.sm2;

    // Update easiness factor
    let ef = sm2.easinessFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
    if (ef < 1.3) ef = 1.3;
    sm2.easinessFactor = Math.round(ef * 100) / 100;

    if (q < 3) {
      // Failed recall — reset
      sm2.repetitions = 0;
      sm2.interval = 1; // Review again tomorrow
      // For immediate retry in same session, set nextReview to 10 min
      sm2.nextReview = Date.now() + 10 * MS_PER_MIN;
    } else {
      // Successful recall
      const reps = sm2.repetitions;
      if (reps === 0) {
        sm2.interval = 1;
      } else if (reps === 1) {
        sm2.interval = 6;
      } else {
        sm2.interval = Math.round(sm2.interval * sm2.easinessFactor);
      }
      sm2.repetitions = reps + 1;
      sm2.nextReview = Date.now() + sm2.interval * MS_PER_DAY;
    }

    sm2.lastReview = Date.now();
    sm2.quality = q;

    return card;
  },

  isDue(card) {
    return card.sm2.nextReview <= Date.now();
  },

  getDueCards(deck, allCards) {
    if (!deck) return [];
    const due = [];
    for (const cid of deck.cardIds) {
      const card = allCards[cid];
      if (card && this.isDue(card)) {
        due.push(card);
      }
    }
    // Sort by nextReview (oldest first), then by repetitions (new cards first)
    due.sort((a, b) => {
      if (a.sm2.nextReview !== b.sm2.nextReview) {
        return a.sm2.nextReview - b.sm2.nextReview;
      }
      return a.sm2.repetitions - b.sm2.repetitions;
    });
    return due;
  },

  getNewCards(deck, allCards) {
    if (!deck) return [];
    const newCards = [];
    for (const cid of deck.cardIds) {
      const card = allCards[cid];
      if (card && card.sm2.repetitions === 0 && card.sm2.quality === null) {
        newCards.push(card);
      }
    }
    return newCards;
  }
};

// ===== 5. STATE MANAGEMENT =====
const State = {
  _data: null,

  init() {
    this._data = Store.init();
    // Apply theme
    this._applyTheme();
    // Run integrity check
    this._integrityCheck();
    return this._data;
  },

  getState() {
    // Re-read from store for multi-tab sync awareness
    // (but keep in-memory copy for performance, refreshed on storage event)
    return this._data;
  },

  _persist() {
    Store.save(this._data);
  },

  _applyTheme() {
    document.documentElement.setAttribute('data-theme', this._data.settings.theme || 'light');
  },

  _integrityCheck() {
    // Find orphaned cards and offer to recover
    const validDeckIds = new Set(this._data.decks.map(d => d.id));
    const orphaned = [];
    for (const [cid, card] of Object.entries(this._data.cards)) {
      if (!validDeckIds.has(card.deckId)) {
        orphaned.push(cid);
      }
    }
    if (orphaned.length > 0) {
      // Automatically clean up orphaned cards
      for (const cid of orphaned) {
        delete this._data.cards[cid];
      }
      this._persist();
    }
  },

  // ---- Deck CRUD ----

  getDeck(id) {
    return this._data.decks.find(d => d.id === id);
  },

  addDeck(name, description) {
    const deck = {
      id: IdGen.deckId(),
      name: name.trim(),
      description: (description || '').trim(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      cardIds: []
    };
    this._data.decks.push(deck);
    this._persist();
    return deck;
  },

  updateDeck(id, updates) {
    const deck = this.getDeck(id);
    if (!deck) return null;
    if (updates.name !== undefined) deck.name = updates.name.trim();
    if (updates.description !== undefined) deck.description = updates.description.trim();
    deck.updatedAt = Date.now();
    this._persist();
    return deck;
  },

  deleteDeck(id) {
    const idx = this._data.decks.findIndex(d => d.id === id);
    if (idx < 0) return false;
    const deck = this._data.decks[idx];
    // Remove all cards in the deck
    for (const cid of deck.cardIds) {
      delete this._data.cards[cid];
    }
    this._data.decks.splice(idx, 1);
    this._persist();
    return true;
  },

  // ---- Card CRUD ----

  getCard(id) {
    return this._data.cards[id] || null;
  },

  getCardsForDeck(deckId) {
    const deck = this.getDeck(deckId);
    if (!deck) return [];
    return deck.cardIds.map(cid => this._data.cards[cid]).filter(Boolean);
  },

  addCard(deckId, front, back) {
    const deck = this.getDeck(deckId);
    if (!deck) return null;
    const cardId = IdGen.cardId();
    const card = {
      id: cardId,
      deckId: deck.id,
      front: front.trim(),
      back: back.trim(),
      createdAt: Date.now(),
      sm2: {
        easinessFactor: 2.5,
        interval: 0,
        repetitions: 0,
        nextReview: Date.now(),
        lastReview: null,
        quality: null
      }
    };
    this._data.cards[cardId] = card;
    deck.cardIds.push(cardId);
    deck.updatedAt = Date.now();
    this._persist();
    return card;
  },

  updateCard(cardId, updates) {
    const card = this.getCard(cardId);
    if (!card) return null;
    if (updates.front !== undefined) card.front = updates.front.trim();
    if (updates.back !== undefined) card.back = updates.back.trim();
    this._persist();
    return card;
  },

  deleteCard(cardId) {
    const card = this.getCard(cardId);
    if (!card) return false;
    const deck = this.getDeck(card.deckId);
    if (deck) {
      const idx = deck.cardIds.indexOf(cardId);
      if (idx >= 0) deck.cardIds.splice(idx, 1);
      deck.updatedAt = Date.now();
    }
    delete this._data.cards[cardId];
    this._persist();
    return true;
  },

  // ---- Review Logging ----

  logReview(quality, isNew) {
    const today = this._getTodayStr();
    if (!this._data.stats.dailyLogs[today]) {
      this._data.stats.dailyLogs[today] = { newCards: 0, reviews: 0, correct: 0, incorrect: 0 };
    }
    const log = this._data.stats.dailyLogs[today];
    log.reviews++;
    if (quality >= 3) {
      log.correct++;
    } else {
      log.incorrect++;
    }
    if (isNew) log.newCards++;
    this._data.stats.totalReviews++;
    this._updateStreak(today);
    this._persist();
  },

  _getTodayStr() {
    const d = new Date();
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  },

  _updateStreak(today) {
    const last = this._data.stats.lastStudyDate;
    this._data.stats.lastStudyDate = today;

    if (!last) {
      this._data.stats.currentStreak = 1;
    } else {
      // Check if last study date was yesterday or today
      const lastDate = new Date(last + 'T00:00:00');
      const todayDate = new Date(today + 'T00:00:00');
      const diffDays = Math.round((todayDate - lastDate) / MS_PER_DAY);

      if (diffDays === 1) {
        this._data.stats.currentStreak++;
      } else if (diffDays > 1) {
        this._data.stats.currentStreak = 1;
      }
      // If diffDays === 0, same day — do nothing
    }

    if (this._data.stats.currentStreak > this._data.stats.longestStreak) {
      this._data.stats.longestStreak = this._data.stats.currentStreak;
    }
  },

  getTodayStats() {
    const today = this._getTodayStr();
    const log = this._data.stats.dailyLogs[today];
    if (!log) return { reviews: 0, correct: 0, incorrect: 0, newCards: 0, total: 0 };
    return {
      ...log,
      total: log.correct + log.incorrect
    };
  },

  getStreak() {
    return {
      current: this._data.stats.currentStreak,
      longest: this._data.stats.longestStreak
    };
  },

  getDueCount() {
    let count = 0;
    for (const card of Object.values(this._data.cards)) {
      if (SM2.isDue(card)) count++;
    }
    return count;
  },

  getCardCounts(deckId) {
    const deck = this.getDeck(deckId);
    if (!deck) return { total: 0, due: 0, new: 0 };
    let total = 0, due = 0, newCards = 0;
    for (const cid of deck.cardIds) {
      const card = this._data.cards[cid];
      if (!card) continue;
      total++;
      if (SM2.isDue(card)) due++;
      if (card.sm2.repetitions === 0 && card.sm2.quality === null) newCards++;
    }
    return { total, due, new: newCards };
  },

  generateActivityData(days) {
    const result = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const key = d.getFullYear() + '-' +
        String(d.getMonth() + 1).padStart(2, '0') + '-' +
        String(d.getDate()).padStart(2, '0');
      const log = this._data.stats.dailyLogs[key];
      result.push({
        date: key,
        studied: !!log && log.reviews > 0,
        count: log ? log.reviews : 0
      });
    }
    return result;
  },

  updateSettings(updates) {
    Object.assign(this._data.settings, updates);
    if (updates.theme) this._applyTheme();
    this._persist();
  },

  resetAllData() {
    this._data = {
      version: APP_VERSION,
      decks: [],
      cards: {},
      stats: {
        totalReviews: 0,
        currentStreak: 0,
        longestStreak: 0,
        lastStudyDate: null,
        dailyLogs: {}
      },
      settings: {
        theme: 'light',
        newCardsPerDay: 20,
        reviewsPerDay: 100,
      }
    };
    this._persist();
    this._applyTheme();
  }
};

// ===== 6. VIEWS — Render functions =====

const Views = {
  _escape(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  },

  _formatDate(ts) {
    if (!ts) return 'Never';
    const d = new Date(ts);
    const now = new Date();
    const diff = now - d;
    if (diff < MS_PER_MIN) return 'Just now';
    if (diff < MS_PER_MIN * 60) return Math.floor(diff / MS_PER_MIN) + 'm ago';
    if (diff < MS_PER_DAY) return Math.floor(diff / (MS_PER_MIN * 60)) + 'h ago';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  },

  _qualityLabel(q) {
    const labels = ['Blackout', 'Wrong, familiar', 'Wrong, easy', 'Hard', 'Hesitated', 'Perfect'];
    return labels[q] || '';
  },

  _qualityBtnClass(q) {
    return 'r' + q;
  },

  // ---- Deck List ----
  renderDeckList(state) {
    if (state.decks.length === 0) {
      return `
        <div class="empty-state">
          <div class="empty-icon">📚</div>
          <h2>No decks yet</h2>
          <p>Create your first flashcard deck to get started.</p>
          <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;">
            <button class="btn btn-primary" data-action="create-deck">+ Create Your First Deck</button>
            <div class="claude-placeholder">
            <div class="claude-icon">🧠</div>
            <h3>AI Flashcard Generation</h3>
            <p>Coming soon — Powered by Claude</p>
          </div>
          </div>
        </div>
      `;
    }

    let html = `
      <div class="page-header">
        <div>
          <h1>My Decks</h1>
          <p>${this._getTotalDueText(state)}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-primary" data-action="create-deck">+ New Deck</button>
          <div class="claude-placeholder">
          <div class="claude-icon">🧠</div>
          <h3>AI Flashcard Generation</h3>
          <p>Coming soon — Powered by Claude</p>
        </div>
        </div>
      </div>
      <div class="deck-grid">
    `;

    for (const deck of state.decks) {
      const counts = State.getCardCounts(deck.id);
      const desc = deck.description || 'No description';
      html += `
        <div class="deck-card" data-action="view-deck" data-deck-id="${deck.id}">
          <h3>${this._escape(deck.name)}</h3>
          <p>${this._escape(desc)}</p>
          <div class="deck-meta">
            <span>${counts.total} cards</span>
            ${counts.due > 0 ? `<span class="deck-badge due">${counts.due} due</span>` : ''}
            ${counts.new > 0 ? `<span class="deck-badge new-card">${counts.new} new</span>` : ''}
          </div>
          <div class="deck-actions">
            <button class="btn btn-sm btn-success" data-action="start-quiz" data-deck-id="${deck.id}"
              ${counts.due === 0 ? 'disabled' : ''}>
              ▶ Study
            </button>
            <button class="btn btn-sm btn-secondary" data-action="edit-deck" data-deck-id="${deck.id}">Edit</button>
            <button class="btn btn-sm btn-danger" data-action="delete-deck" data-deck-id="${deck.id}">Delete</button>
          </div>
        </div>
      `;
    }

    html += '</div>';
    return html;
  },

  _getTotalDueText(state) {
    const due = State.getDueCount();
    if (due === 0) return 'All caught up! 🎉';
    return `${due} card${due !== 1 ? 's' : ''} to review today`;
  },

  // ---- Deck View ----
  renderDeckView(state, deckId) {
    const deck = State.getDeck(deckId);
    if (!deck) {
      return `<div class="empty-state"><h2>Deck not found</h2><p><a href="#decks">← Back to decks</a></p></div>`;
    }

    const cards = State.getCardsForDeck(deckId);
    const counts = State.getCardCounts(deckId);

    let html = `
      <div class="page-header">
        <div>
          <a href="#decks" class="back-link" style="font-size:0.85rem;color:var(--text-secondary);">← All Decks</a>
          <h1>${this._escape(deck.name)}</h1>
          <p>${deck.description ? this._escape(deck.description) : ''}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-success" data-action="start-quiz" data-deck-id="${deck.id}"
            ${counts.due === 0 ? 'disabled' : ''}>▶ Study (${counts.due})</button>
          <button class="btn btn-primary" data-action="add-card" data-deck-id="${deck.id}">+ Add Card</button>
        </div>
      </div>
      <div style="display:flex;gap:16px;margin-bottom:20px;flex-wrap:wrap;">
        <span style="font-size:0.9rem;color:var(--text-secondary);">📊 ${counts.total} total · ${counts.due} due · ${counts.new} new</span>
        <button class="btn btn-sm btn-secondary" data-action="import-csv" data-deck-id="${deck.id}">📥 Import CSV</button>
        <button class="btn btn-sm btn-secondary" data-action="export-csv" data-deck-id="${deck.id}">📤 Export CSV</button>
      </div>
    `;

    if (cards.length === 0) {
      html += `
        <div class="empty-state">
          <div class="empty-icon">🃏</div>
          <h2>No cards yet</h2>
          <p>Add your first flashcard to start studying.</p>
          <button class="btn btn-primary" data-action="add-card" data-deck-id="${deck.id}">+ Add Your First Card</button>
        </div>
      `;
    } else {
      html += `<div class="card-list">`;
      for (const card of cards) {
        const nextReview = card.sm2.lastReview
          ? (SM2.isDue(card) ? '<span style="color:var(--danger);font-weight:600;">Due now</span>'
              : 'Next: ' + this._formatDate(card.sm2.nextReview))
          : 'New card';
        const qualityStr = card.sm2.quality !== null
          ? `${card.sm2.quality}/5 · EF: ${card.sm2.easinessFactor}`
          : 'Not reviewed';

        html += `
          <div class="card-item">
            <div class="card-texts">
              <div class="card-front">${this._escape(card.front)}</div>
              <div class="card-back">${this._escape(card.back)}</div>
            </div>
            <div class="card-info">
              <span>${qualityStr}</span>
              <span>${nextReview}</span>
            </div>
            <div class="card-actions">
              <button class="btn btn-sm btn-secondary" data-action="edit-card" data-card-id="${card.id}">✏️</button>
              <button class="btn btn-sm btn-danger" data-action="delete-card" data-card-id="${card.id}">🗑️</button>
            </div>
          </div>
        `;
      }
      html += `</div>`;
    }

    return html;
  },

  // ---- Quiz ----
  renderPreQuiz(state, deckId) {
    const deck = State.getDeck(deckId);
    if (!deck) {
      return `<div class="empty-state"><h2>Deck not found</h2></div>`;
    }

    const dueCards = SM2.getDueCards(deck, state.cards);
    if (dueCards.length === 0) {
      return `
        <div class="empty-state">
          <div class="empty-icon">🎉</div>
          <h2>All caught up!</h2>
          <p>No cards to review in "${this._escape(deck.name)}". Come back later!</p>
          <a href="#deck?id=${deckId}" class="btn btn-secondary">← Back to Deck</a>
        </div>
      `;
    }

    const counts = State.getCardCounts(deckId);
    return `
      <div class="quiz-container">
        <div class="page-header" style="justify-content:center;text-align:center;">
          <div>
            <h1>📝 ${this._escape(deck.name)}</h1>
            <p>${dueCards.length} card${dueCards.length !== 1 ? 's' : ''} to review today</p>
          </div>
        </div>
        <div style="text-align:center;margin-bottom:24px;">
          <p style="color:var(--text-secondary);font-size:0.9rem;">
            ${counts.new > 0 ? counts.new + ' new cards available · ' : ''}
            ${dueCards.length - counts.new} reviews due
          </p>
        </div>
        <div style="display:flex;gap:12px;justify-content:center;">
          <button class="btn btn-primary btn-lg" data-action="start-session" data-deck-id="${deckId}">
            ▶ Start Quiz
          </button>
          <a href="#deck?id=${deckId}" class="btn btn-secondary">Back</a>
        </div>
      </div>
    `;
  },

  // Quiz session state (in-memory only)
  _session: null,

  initSession(deckId) {
    const state = State.getState();
    const deck = State.getDeck(deckId);
    const dueCards = SM2.getDueCards(deck, state.cards);
    this._session = {
      deckId,
      cards: dueCards,
      currentIndex: 0,
      flipped: false,
      startTime: Date.now(),
      results: [] // { cardId, quality, isNew }
    };
  },

  renderQuizCard() {
    const sess = this._session;
    if (!sess || sess.currentIndex >= sess.cards.length) {
      return this.renderSessionComplete();
    }

    const card = sess.cards[sess.currentIndex];
    const total = sess.cards.length;
    const current = sess.currentIndex + 1;
    const progress = Math.round((current / total) * 100);

    return `
      <div class="quiz-container">
        <div class="quiz-progress">
          Card ${current} of ${total}
          <div class="quiz-progress-bar">
            <div class="quiz-progress-fill" style="width:${progress}%"></div>
          </div>
        </div>

        <div class="flashcard ${sess.flipped ? 'flipped' : ''}" id="quiz-card">
          <div class="flashcard-inner">
            <div class="flashcard-front">
              <div class="card-label">Front</div>
              <div class="card-content">${this._escape(card.front)}</div>
            </div>
            <div class="flashcard-back">
              <div class="card-label">Back</div>
              <div class="card-content">${this._escape(card.back)}</div>
            </div>
          </div>
        </div>

        ${!sess.flipped ? `
          <div class="quiz-actions">
            <button class="btn btn-primary" data-action="flip-card">Show Answer</button>
          </div>
        ` : `
          <div style="text-align:center;margin-bottom:8px;">
            <p style="font-size:0.85rem;color:var(--text-secondary);margin-bottom:12px;">
              How well did you remember?
            </p>
            <div class="rating-row">
              ${[0,1,2,3,4,5].map(q => `
                <button class="rating-btn ${this._qualityBtnClass(q)}"
                        data-action="rate-card" data-quality="${q}"
                        title="${this._qualityLabel(q)}">
                  <span class="rating-num">${q}</span>
                  <span class="rating-label">${this._qualityLabel(q).split(',')[0]}</span>
                </button>
              `).join('')}
            </div>
          </div>
        `}
      </div>
    `;
  },

  renderSessionComplete() {
    const sess = this._session;
    if (!sess) return '';

    const correct = sess.results.filter(r => r.quality >= 3).length;
    const total = sess.results.length;
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const elapsed = Math.round((Date.now() - sess.startTime) / 1000);
    const mins = Math.floor(elapsed / 60);
    const secs = elapsed % 60;

    let grade = '';
    let emoji = '';
    if (pct >= 90) { grade = 'Excellent!'; emoji = '🏆'; }
    else if (pct >= 70) { grade = 'Great job!'; emoji = '🎉'; }
    else if (pct >= 50) { grade = 'Keep practicing!'; emoji = '💪'; }
    else { grade = 'Study more!'; emoji = '📖'; }

    return `
      <div class="quiz-container">
        <div class="session-summary">
          <div style="font-size:3rem;margin-bottom:8px;">${emoji}</div>
          <h2>${grade}</h2>
          <p style="color:var(--text-secondary);margin-bottom:8px;">Session complete</p>
          <div class="big-number">${pct}%</div>
          <p style="color:var(--text-secondary);font-size:0.9rem;">${correct}/${total} correct</p>

          <div class="session-stats">
            <div class="session-stat">
              <div class="stat-value" style="color:var(--success);">${correct}</div>
              <div class="stat-label">Correct</div>
            </div>
            <div class="session-stat">
              <div class="stat-value" style="color:var(--danger);">${total - correct}</div>
              <div class="stat-label">Incorrect</div>
            </div>
            <div class="session-stat">
              <div class="stat-value">${mins}:${String(secs).padStart(2, '0')}</div>
              <div class="stat-label">Duration</div>
            </div>
          </div>

          <div class="session-actions">
            <button class="btn btn-primary" data-action="start-session" data-deck-id="${sess.deckId}">🔄 Study Again</button>
            <a href="#deck?id=${sess.deckId}" class="btn btn-secondary">← Deck</a>
            <a href="#decks" class="btn btn-secondary">All Decks</a>
          </div>
        </div>
      </div>
    `;
  },

  // ---- Stats Dashboard ----
  renderStats(state) {
    const today = State.getTodayStats();
    const streak = State.getStreak();
    const dueCount = State.getDueCount();
    const totalCards = Object.keys(state.cards).length;
    const mastered = Object.values(state.cards).filter(c => c.sm2.interval >= 21).length;
    const activity = State.generateActivityData(49); // 7 weeks

    if (state.stats.totalReviews === 0) {
      return `
        <div class="empty-state">
          <div class="empty-icon">📊</div>
          <h2>No stats yet</h2>
          <p>Start studying to see your progress and activity!</p>
          <a href="#decks" class="btn btn-primary">Go to Decks</a>
        </div>
      `;
    }

    return `
      <div class="page-header">
        <h1>📊 Your Progress</h1>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-value">${today.reviews}</div>
          <div class="stat-label">Reviewed Today</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${today.reviews > 0 ? Math.round((today.correct / (today.correct + today.incorrect || 1)) * 100) : 0}%</div>
          <div class="stat-label">Today's Accuracy</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" style="color:var(--success);">${streak.current}</div>
          <div class="stat-label">Current Streak (days)</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" style="color:var(--warning);">${streak.longest}</div>
          <div class="stat-label">Longest Streak</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${state.stats.totalReviews}</div>
          <div class="stat-label">Total Reviews</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${totalCards}</div>
          <div class="stat-label">Total Cards</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" style="color:var(--accent);">${mastered}</div>
          <div class="stat-label">Mastered (≥21d)</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" style="color:var(--danger);">${dueCount}</div>
          <div class="stat-label">Due Today</div>
        </div>
      </div>

      <div class="activity-calendar">
        <h3>📅 Activity (last 7 weeks)</h3>
        <div style="overflow-x:auto;">
          <div class="calendar-grid">
            ${['Mon','','Wed','','Fri','','Sun'].map(d =>
              `<div class="calendar-day-label">${d}</div>`
            ).join('')}
            ${activity.map(a => a.future ? '<div class="calendar-day future"></div>' : `
              <div class="calendar-day ${a.studied ? 'active' : 'empty'}"
                   title="${a.date}: ${a.count} reviews">
                ${a.studied ? '✓' : ''}
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <div style="margin-top:24px;">
        <button class="btn btn-sm btn-secondary" data-action="export-all">📤 Export All Data</button>
      </div>
    `;
  },

  // ---- Settings ----
  renderSettings(state) {
    const s = state.settings;
    return `
      <div class="page-header">
        <h1>⚙️ Settings</h1>
      </div>

      <div class="settings-section">
        <h3>Appearance</h3>
        <div class="setting-row">
          <div class="setting-label">
            <strong>Dark Mode</strong>
            <span>Switch between light and dark theme</span>
          </div>
          <div class="setting-control">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
              <input type="checkbox" id="theme-checkbox" ${s.theme === 'dark' ? 'checked' : ''}
                     data-action="toggle-theme-setting">
              <span>${s.theme === 'dark' ? '🌙 Dark' : '☀️ Light'}</span>
            </label>
          </div>
        </div>
      </div>

      <div class="settings-section">
        <h3>Study Limits</h3>
        <div class="setting-row">
          <div class="setting-label">
            <strong>New Cards Per Day</strong>
            <span>Maximum number of new cards to introduce each day</span>
          </div>
          <div class="setting-control">
            <input type="number" class="form-input" style="width:80px;text-align:center;"
                   id="setting-new-cards" value="${s.newCardsPerDay}" min="1" max="200"
                   data-action="update-setting" data-setting="newCardsPerDay">
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <strong>Reviews Per Day</strong>
            <span>Maximum number of review cards per day</span>
          </div>
          <div class="setting-control">
            <input type="number" class="form-input" style="width:80px;text-align:center;"
                   id="setting-reviews" value="${s.reviewsPerDay}" min="1" max="500"
                   data-action="update-setting" data-setting="reviewsPerDay">
          </div>
        </div>
      </div>

      

              <div class="settings-section" style="border:2px solid var(--accent);background:var(--accent-light);">
        <h3>💾 Data Management — Move Your Progress</h3>
        <p style="font-size:0.85rem;color:var(--text-secondary);margin-bottom:16px;">
          Extract your data to a file, then import it on another device (phone, laptop, etc.) to continue exactly where you left off.
          <strong>All your learning progress, streaks, and stats are preserved.</strong>
        </p>
        <div class="setting-row">
          <div class="setting-label">
            <strong>📤 Extract My Data</strong>
            <span>Download EVERYTHING (decks, cards, progress, streaks) as a backup file. Use this when switching devices or creating a backup.</span>
          </div>
          <div class="setting-control">
            <button class="btn btn-primary" data-action="export-all">📤 Extract Data</button>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <strong>📥 Import My Data</strong>
            <span>Upload a previously extracted backup file to restore all your decks, cards, and learning progress.</span>
          </div>
          <div class="setting-control">
            <div class="file-input-wrapper">
              <button class="btn btn-success">📥 Import Data</button>
              <input type="file" accept=".json" data-action="import-json">
            </div>
          </div>
        </div>
        <p style="font-size:0.78rem;color:var(--text-muted);margin-top:12px;">
          💡 <strong>Tip:</strong> On your phone, tap "Extract Data" → save the file → send it to another device → tap "Import Data" there to pick up right where you left off.
        </p>
      </div>

      <div class="settings-section">
        <h3>Danger Zone</h3>
        <div class="setting-row">
          <div class="setting-label">
            <strong>Reset All Data</strong>
            <span>Delete all decks, cards, and progress. This cannot be undone.</span>
          </div>
          <div class="setting-control">
            <button class="btn btn-sm btn-danger" data-action="reset-all">🗑️ Reset</button>
          </div>
        </div>
      </div>

      <div style="text-align:center;padding:20px;color:var(--text-muted);font-size:0.8rem;">
        Claude Flashlearning v${APP_VERSION} · Data stored in browser localStorage
      </div>
    `;
  },

  // ===== 7. ROUTER AND EVENT HANDLERS =====

const Router = {
  init() {
    // Handle hash changes
    window.addEventListener('hashchange', () => this.navigate());
    // Handle storage events (multi-tab sync)
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY || e.key === null) {
        // Another tab modified data — reload state and re-render
        const state = Store.load();
        if (state) {
          State._data = state;
          State._applyTheme();
          this.navigate();
        }
      }
    });
    // Initial navigation
    this.navigate();
  },

  navigate() {
    const hash = window.location.hash.slice(1) || 'decks';
    const [page, queryString] = hash.split('?');
    const params = {};
    if (queryString) {
      queryString.split('&').forEach(pair => {
        const [k, v] = pair.split('=');
        params[k] = decodeURIComponent(v || '');
      });
    }

    const state = State.getState();
    const content = document.getElementById('main-content');
    let html = '';

    // Update nav active state
    document.querySelectorAll('[data-nav]').forEach(el => {
      el.classList.toggle('active', el.dataset.page === page);
    });

    // Clean up any quiz session if leaving quiz page
    if (page !== 'quiz' && page !== 'deck') {
      // Keep session if returning to deck
    }
    if (page !== 'quiz') {
      Views._session = null;
    }

    try {
      switch (page) {
        case 'decks':
          html = Views.renderDeckList(state);
          break;
        case 'deck':
          html = Views.renderDeckView(state, params.id);
          break;
        case 'quiz':
          html = Views.renderPreQuiz(state, params.id);
          break;
        case 'stats':
          html = Views.renderStats(state);
          break;
        case 'settings':
          html = Views.renderSettings(state);
          break;
        default:
          html = Views.renderDeckList(state);
      }
    } catch (e) {
      console.error('Render error:', e);
      html = `<div class="empty-state"><h2>Something went wrong</h2><p>${Views._escape(e.message)}</p>
        <button class="btn btn-primary" onclick="location.hash='decks'">Go to Decks</button></div>`;
    }

    content.innerHTML = html;
    this._attachHandlers();
  },

  _attachHandlers() {
    // Handlers are attached once to document.body (never duplicated)
    if (this._handlersAttached) return;
    this._handlersAttached = true;

    // ---- Global click delegation on body (covers main-content AND modals) ----
    document.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const deckId = btn.dataset.deckId;
      const cardId = btn.dataset.cardId;
      const quality = btn.dataset.quality;

      switch (action) {
        // Decks
        case 'create-deck': this._showCreateDeckModal(); break;
        case 'view-deck': location.hash = 'deck?id=' + btn.dataset.deckId; break;
        case 'edit-deck': this._showEditDeckModal(btn.dataset.deckId); break;
        case 'delete-deck': this._confirmDeleteDeck(btn.dataset.deckId); break;

        // Cards
        case 'add-card': this._showAddCardModal(btn.dataset.deckId); break;
        case 'edit-card': this._showEditCardModal(btn.dataset.cardId); break;
        case 'delete-card': this._confirmDeleteCard(btn.dataset.cardId); break;

        // Quiz
        case 'start-session':
          // From pre-quiz screen — start the session
          Views.initSession(btn.dataset.deckId);
          {
            const content = document.getElementById('main-content');
            content.innerHTML = Views.renderQuizCard();
            Router._attachHandlers();
          }
          break;
        case 'start-quiz':
          // From deck card — skip pre-quiz, go directly into quiz
          Views.initSession(btn.dataset.deckId);
          {
            const content = document.getElementById('main-content');
            content.innerHTML = Views.renderQuizCard();
            Router._attachHandlers();
          }
          break;
        case 'flip-card':
          Views._session.flipped = true;
          const cardEl = document.getElementById('quiz-card');
          if (cardEl) {
            cardEl.classList.add('flipped');
            // Re-render to show rating buttons
            setTimeout(() => {
              document.getElementById('main-content').innerHTML = Views.renderQuizCard();
              Router._attachHandlers();
            }, 100);
          }
          break;
        case 'rate-card':
          this._handleRate(parseInt(quality));
          break;

        // Stats & Export
        case 'export-all': this._exportAllJSON(); break;
        case 'export-csv': this._exportDeckCSV(btn.dataset.deckId); break;
        case 'import-csv': this._showImportCSV(btn.dataset.deckId); break;
        case 'import-json': this._handleImportJSON(btn); break;
        case 'reset-all': this._confirmResetAll(); break;
        case 'toggle-theme': this._toggleTheme(); break;
        case 'toggle-theme-setting': this._toggleThemeFromSetting(btn); break;

        // Modal
        case 'modal-close': this._closeModal(); break;
        case 'confirm-yes': this._handleConfirmYes(); break;
        case 'confirm-no': this._closeModal(); break;

        // Settings
        case 'update-setting': this._updateNumberSetting(btn); break;

        // Import CSV confirm
        case 'import-csv-confirm': this._doImportCSV(btn); break;
      }
    });

    // Input changes for settings (on body to cover modal content too)
    document.body.addEventListener('change', (e) => {
      const el = e.target.closest('[data-action]');
      if (!el) return;
      if (el.dataset.action === 'toggle-theme-setting') {
        this._toggleThemeFromSetting(el);
      }
    });
  },

  // ---- Modal helpers ----

  _openModal(title, bodyHtml, extraClass) {
    const overlay = document.getElementById('modal-overlay');
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = bodyHtml;
    overlay.classList.remove('hidden');
  },

  _closeModal() {
    document.getElementById('modal-overlay').classList.add('hidden');
    // Clear pending confirm
    delete this._pendingConfirm;
  },

  _showToast(message) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => toast.classList.add('hidden'), 3000);
  },

  // ---- Deck Modals ----

  _showCreateDeckModal() {
    this._openModal('Create New Deck', `
      <div class="form-group">
        <label for="deck-name">Deck Name</label>
        <input type="text" class="form-input" id="deck-name" placeholder="e.g. Spanish Vocabulary" autofocus>
      </div>
      <div class="form-group">
        <label for="deck-desc">Description (optional)</label>
        <textarea class="form-textarea" id="deck-desc" placeholder="Brief description of this deck" rows="2"></textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-action="modal-close">Cancel</button>
        <button class="btn btn-primary" id="modal-submit-deck">Create Deck</button>
      </div>
    `);

    // Attach submit handler
    document.getElementById('modal-submit-deck').addEventListener('click', () => {
      const name = document.getElementById('deck-name').value.trim();
      if (!name) {
        this._showToast('Please enter a deck name');
        return;
      }
      State.addDeck(name, document.getElementById('deck-desc').value.trim());
      this._closeModal();
      this._showToast(`Deck "${name}" created!`);
      this.navigate();
    });

    // Enter key support
    document.getElementById('deck-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.getElementById('modal-submit-deck').click();
    });
    setTimeout(() => document.getElementById('deck-name').focus(), 100);
  },

  _showEditDeckModal(deckId) {
    const deck = State.getDeck(deckId);
    if (!deck) return;
    this._openModal('Edit Deck', `
      <div class="form-group">
        <label for="deck-name">Deck Name</label>
        <input type="text" class="form-input" id="deck-name" value="${Views._escape(deck.name)}" autofocus>
      </div>
      <div class="form-group">
        <label for="deck-desc">Description</label>
        <textarea class="form-textarea" id="deck-desc" rows="2">${Views._escape(deck.description)}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-action="modal-close">Cancel</button>
        <button class="btn btn-primary" id="modal-submit-deck">Save</button>
      </div>
    `);

    document.getElementById('modal-submit-deck').addEventListener('click', () => {
      const name = document.getElementById('deck-name').value.trim();
      if (!name) { this._showToast('Please enter a deck name'); return; }
      State.updateDeck(deckId, { name, description: document.getElementById('deck-desc').value.trim() });
      this._closeModal();
      this._showToast('Deck updated!');
      this.navigate();
    });
  },

  _confirmDeleteDeck(deckId) {
    const deck = State.getDeck(deckId);
    if (!deck) return;
    this._pendingConfirm = { action: 'delete-deck', deckId };
    this._openModal('Delete Deck', `
      <div class="confirm-body">
        <p>Are you sure you want to delete <strong>"${Views._escape(deck.name)}"</strong>?
        This will permanently remove the deck and all its cards.</p>
        <div class="confirm-actions">
          <button class="btn btn-secondary" data-action="confirm-no">Cancel</button>
          <button class="btn btn-danger" data-action="confirm-yes">Delete</button>
        </div>
      </div>
    `);
  },

  // ---- Card Modals ----

  _showAddCardModal(deckId) {
    this._openModal('Add Card', `
      <div class="form-group">
        <label for="card-front">Front (question)</label>
        <textarea class="form-textarea" id="card-front" placeholder="Enter the question or prompt" rows="2" autofocus></textarea>
      </div>
      <div class="form-group">
        <label for="card-back">Back (answer)</label>
        <textarea class="form-textarea" id="card-back" placeholder="Enter the answer" rows="3"></textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-action="modal-close">Cancel</button>
        <button class="btn btn-primary" id="modal-submit-card">Add Card</button>
      </div>
    `);

    document.getElementById('modal-submit-card').addEventListener('click', () => {
      const front = document.getElementById('card-front').value.trim();
      const back = document.getElementById('card-back').value.trim();
      if (!front) { this._showToast('Front cannot be empty'); return; }
      if (!back) { this._showToast('Back cannot be empty'); return; }
      State.addCard(deckId, front, back);
      this._closeModal();
      this._showToast('Card added!');
      this.navigate();
    });

    // Ctrl+Enter to submit
    document.getElementById('card-back').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        document.getElementById('modal-submit-card').click();
      }
    });
    setTimeout(() => document.getElementById('card-front').focus(), 100);
  },

  _showEditCardModal(cardId) {
    const card = State.getCard(cardId);
    if (!card) return;
    this._openModal('Edit Card', `
      <div class="form-group">
        <label for="card-front">Front (question)</label>
        <textarea class="form-textarea" id="card-front" rows="2" autofocus>${Views._escape(card.front)}</textarea>
      </div>
      <div class="form-group">
        <label for="card-back">Back (answer)</label>
        <textarea class="form-textarea" id="card-back" rows="3">${Views._escape(card.back)}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-action="modal-close">Cancel</button>
        <button class="btn btn-primary" id="modal-submit-card">Save</button>
      </div>
    `);

    document.getElementById('modal-submit-card').addEventListener('click', () => {
      const front = document.getElementById('card-front').value.trim();
      const back = document.getElementById('card-back').value.trim();
      if (!front) { this._showToast('Front cannot be empty'); return; }
      if (!back) { this._showToast('Back cannot be empty'); return; }
      State.updateCard(cardId, { front, back });
      this._closeModal();
      this._showToast('Card updated!');
      this.navigate();
    });
  },

  _confirmDeleteCard(cardId) {
    const card = State.getCard(cardId);
    if (!card) return;
    this._pendingConfirm = { action: 'delete-card', cardId };
    this._openModal('Delete Card', `
      <div class="confirm-body">
        <p>Are you sure you want to delete this card?</p>
        <p style="font-weight:600;font-size:1.1rem;">"${Views._escape(card.front)}"</p>
        <div class="confirm-actions">
          <button class="btn btn-secondary" data-action="confirm-no">Cancel</button>
          <button class="btn btn-danger" data-action="confirm-yes">Delete</button>
        </div>
      </div>
    `);
  },

  // ---- Confirm Handler ----
  _handleConfirmYes() {
    const pending = this._pendingConfirm;
    if (!pending) { this._closeModal(); return; }

    switch (pending.action) {
      case 'delete-deck':
        State.deleteDeck(pending.deckId);
        this._showToast('Deck deleted');
        this.navigate();
        break;
      case 'delete-card':
        State.deleteCard(pending.cardId);
        this._showToast('Card deleted');
        this.navigate();
        break;
      case 'reset-all':
        State.resetAllData();
        this._showToast('All data has been reset');
        this.navigate();
        break;
    }

    delete this._pendingConfirm;
    this._closeModal();
  },

  // ---- Quiz Handlers ----

  _handleRate(quality) {
    const sess = Views._session;
    if (!sess || sess.currentIndex >= sess.cards.length) return;

    const card = sess.cards[sess.currentIndex];
    const isNew = card.sm2.repetitions === 0 && card.sm2.quality === null;

    // Apply SM-2
    SM2.apply(card, quality);

    // Log review
    State.logReview(quality, isNew);

    // Store result
    sess.results.push({ cardId: card.id, quality, isNew });

    // Advance to next card
    sess.currentIndex++;
    sess.flipped = false;

    // Re-render
    const content = document.getElementById('main-content');
    if (sess.currentIndex >= sess.cards.length) {
      content.innerHTML = Views.renderSessionComplete();
    } else {
      content.innerHTML = Views.renderQuizCard();
    }
    Router._attachHandlers();
  },

  // ---- Theme ----

  _toggleTheme() {
    const state = State.getState();
    const newTheme = state.settings.theme === 'dark' ? 'light' : 'dark';
    State.updateSettings({ theme: newTheme });
    // Update theme button text
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.textContent = newTheme === 'dark' ? '☀️' : '🌙';
    this.navigate();
  },

  _toggleThemeFromSetting(el) {
    const checked = el.checked;
    const newTheme = checked ? 'dark' : 'light';
    State.updateSettings({ theme: newTheme });
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.textContent = newTheme === 'dark' ? '☀️' : '🌙';
    // Update the label text next to the checkbox
    const label = el.closest('label');
    if (label) label.querySelector('span').textContent = newTheme === 'dark' ? '🌙 Dark' : '☀️ Light';
  },

  // ---- Export / Import ----

  _exportAllJSON() {
    const state = State.getState();
    const json = Store.exportJSON(state);
    this._downloadFile(json, 'flashcard-data.json', 'application/json');
    this._showToast('✅ Data extracted! Save this file — use it to restore progress on any device.');
  },

  _exportDeckCSV(deckId) {
    const state = State.getState();
    const deck = State.getDeck(deckId);
    if (!deck) return;
    const csv = Store.exportCSV(state, deckId);
    if (!csv) { this._showToast('No cards to export'); return; }
    this._downloadFile(csv, `${deck.name.replace(/[^a-z0-9]/gi, '_')}.csv`, 'text/csv');
    this._showToast('CSV exported!');
  },

  _downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  _handleImportJSON(inputEl) {
    const file = inputEl.files && inputEl.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        this._doImportJSON(e.target.result);
      } catch (err) {
        this._showToast('Import failed: ' + err.message);
      }
    };
    reader.readAsText(file);
    // Reset input so same file can be re-imported
    inputEl.value = '';
  },

  _doImportJSON(jsonText) {
    const state = State.getState();
    const result = Store.importJSON(state, jsonText);
    if (result.success) {
      State._persist();
      this._showToast('✅ Data imported! All decks, cards, and learning progress restored.');
      this.navigate();
    } else {
      this._showToast('Import error: ' + result.error);
    }
  },

  _showImportCSV(deckId) {
    this._openModal('Import CSV', `
      <div class="form-group">
        <label>Select CSV file</label>
        <p style="font-size:0.85rem;color:var(--text-secondary);margin-bottom:12px;">
          CSV format: first column = front, second column = back. Header row required.
        </p>
        <input type="file" accept=".csv" id="csv-file-input">
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-action="modal-close">Cancel</button>
        <button class="btn btn-primary" data-action="import-csv-confirm" data-deck-id="${deckId}">Import</button>
      </div>
    `);
  },

  
  _doImportCSV(btn) {
    const deckId = btn.dataset.deckId;
    const fileInput = document.getElementById('csv-file-input');
    if (!fileInput || !fileInput.files || !fileInput.files[0]) {
      this._showToast('Please select a CSV file');
      return;
    }
    const file = fileInput.files[0];
    const reader = new FileReader();
    reader.onload = (e) => {
      const state = State.getState();
      const result = Store.importCSV(state, e.target.result, deckId);
      if (result.success) {
        State._persist();
        this._closeModal();
        this._showToast(`Imported ${result.count || 0} cards!`);
        this.navigate();
      } else {
        this._showToast('Import error: ' + result.error);
      }
    };
    reader.readAsText(file);
  },

  // ---- Settings ----

  _updateNumberSetting(btn) {
    const setting = btn.dataset.setting;
    const val = parseInt(btn.value);
    if (isNaN(val) || val < 1) {
      btn.value = State.getState().settings[setting];
      return;
    }
    State.updateSettings({ [setting]: val });
  },

  _confirmResetAll() {
    this._pendingConfirm = { action: 'reset-all' };
    this._openModal('Reset All Data', `
      <div class="confirm-body">
        <p>This will permanently delete ALL decks, cards, stats, and settings. This cannot be undone!</p>
        <p style="font-weight:600;color:var(--danger);">Are you absolutely sure?</p>
        <div class="confirm-actions">
          <button class="btn btn-secondary" data-action="confirm-no">Cancel</button>
          <button class="btn btn-danger" data-action="confirm-yes">Yes, Reset Everything</button>
        </div>
      </div>
    `);
  },

  
  
  
  };

// ===== 8. INITIALIZATION =====
document.addEventListener('DOMContentLoaded', () => {
  // Initialize state
  State.init();

  // Set theme button text
  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    const isDark = State.getState().settings.theme === 'dark';
    themeBtn.textContent = isDark ? '☀️' : '🌙';
  }

  // Start router
  Router.init();
});