# 🧠 Claude Flashlearning

A minimal flashcard & multiple-choice learning app with **spaced repetition**. Built with vanilla HTML, CSS, and JavaScript — runs entirely in your browser with localStorage.

## ✨ Features

- **📚 Decks & Cards** — Create decks, add flashcard or multiple-choice cards
- **🧠 Spaced Repetition (SM-2)** — Intelligent scheduling to review cards at the optimal interval
- **📊 Stats Dashboard** — Track daily activity, streaks, accuracy, and mastered cards
- **📤 Import/Export** — Export decks as JSON or CSV, import backups with progress preserved
- **🌙 Dark Mode** — Light and dark theme with system-aware defaults
- **📱 Mobile Friendly** — Responsive design works on phones, tablets, and desktops
- **🤖 AI Generation** — Coming soon, powered by Claude

## 🚀 How to Use

### Option 1: Open Locally

Open `index.html` in your browser — no server, no build step, no dependencies.

### Option 2: GitHub Pages

1. Fork this repo
2. Go to **Settings → Pages**
3. Set source to `main` branch, root (`/`)
4. Your app is live at `https://<username>.github.io/claude-flashlearning/`

## 📖 Usage Guide

### Creating a Deck
1. Click **+ New Deck** on the Decks page
2. Give it a name and optional description
3. Add cards manually or import from CSV

### Studying
1. Open a deck and click **▶ Study**
2. For flashcards: flip to reveal the answer, then rate your recall (0-5)
3. For multiple-choice: select your answer to see if you're correct
4. The SM-2 algorithm schedules your next review based on performance

### Stats
- Track your daily streak, review counts, and accuracy on the **Stats** page
- Activity calendar shows your study history for the last 7 weeks

### Importing & Exporting
- **Export**: Download individual decks as CSV, or export all data as JSON
- **Import**: Restore a previous backup or import cards from CSV
- **Cross-Device**: Export your data on one device, import on another — all progress is preserved

## 🛠️ Tech Stack

| Layer       | Technology          |
|-------------|---------------------|
| Structure   | HTML5               |
| Styling     | CSS3 (Custom Properties) |
| Logic       | Vanilla JavaScript (ES6+) |
| Storage     | localStorage with auto-backup |
| Scheduling  | SM-2 Algorithm      |

## 📄 License

MIT — feel free to use, modify, and share.

---

Made with 🧠 by [Claude Flashlearning](https://github.com/liamartibi7f2/claude-flashlearning)