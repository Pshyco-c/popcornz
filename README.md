# Popcorn

A modern dark-themed movie and TV catalog web application built with a Python Flask backend, TMDB metadata integration, and a custom HTML/CSS/ES-Module frontend.

## Features

- **Editorial Home & Hero Showcase**: Auto-playing endless hero spotlight carousel paired with a tabbed discovery bar (`Trending Now`, `Popular`, `Now Playing`, `Top Rated`, `TV Series`, `Vivamax`) and live genre filters.
- **Category & Catalog Browsing**: Dedicated views for Movies, TV Shows, Vivamax Films & Series, search results, and sorting by popularity, rating, or release date.
- **Dedicated Watch Page**: Custom HTML5 cinema player with playback controls, quality selection, inline trailer mode, TV season/episode switcher, cast carousel, and recommendations.
- **Personal Library**: Browser-stored **My List** watchlist and **Continue Watching** history via `localStorage`.

## Tech Stack

- **Backend**: Python, Flask
- **Frontend**: Semantic HTML, modern CSS, native ES Modules (`frontend/`)
- **Metadata**: TMDB v3 API

## Quick Setup

1. **Install Python dependencies**:

   ```bash
   pip install flask cryptography curl_cffi
   ```

2. **Configure environment variables**:

   Copy `.env.example` to `.env` and add your keys:

   ```env
   TMDB_API_KEY=your_tmdb_v3_api_key_here
   PROXY_SECRET=replace_with_a_long_random_secret
   FLASK_HOST=127.0.0.1
   FLASK_PORT=5000
   FLASK_DEBUG=0
   ```

   > Keep `.env` private and out of version control (`.gitignore` already excludes it).

3. **Run the application**:

   ```bash
   python app.py
   ```

   Open `http://127.0.0.1:5000` in your browser.

## Project Structure

```text
├── app.py                  # Flask server & TMDB API routes
├── .env.example            # Environment variable template
├── .gitignore
└── frontend/
    ├── index.html          # Home, catalog browse, search & My List
    ├── watch.html          # Watch page & custom video player
    ├── styles.css          # Theme & responsive layout styles
    └── js/
        ├── api.js          # Frontend API client
        ├── app.js          # Home & browse controller
        ├── player.js       # Custom video player controller
        ├── storage.js      # Watchlist & watch history storage
        ├── ui.js           # Reusable UI cards, carousel & nav helpers
        └── watch.js        # Watch page controller
```
