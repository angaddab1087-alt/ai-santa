# Bells GPT (AI Santa) — Your Wish. Your Prompt. Your AI Santa.

A 3D Minecraft-style workshop where Santa answers your wishes. Every chat leaves a glowing gift on the desk (click a gift to reopen that chat).

## Run (2 steps)
1. Copy `.env.example` to `.env` and paste your NVIDIA API key(s) (`NVIDIA_API_KEYS=nvapi-...,nvapi-...`).
2. `npm start` (needs Node 18+, no installs) → open **http://localhost:3000**

Keys stay on the server in `.env`; they are never sent to the browser and are not part of this ZIP.

## Features
- Natural-language wishes in any language, answered live by an NVIDIA-hosted LLM (default `meta/llama-3.3-70b-instruct`)
- Categories: Creative, Productivity, Logic, Contextual, Ambiguous, Refusal (shown as a tag on each answer)
- Follow-up memory (last 16 messages): "make it shorter", "translate that", ...
- Honest and safe: impossible actions (send email, real snow) are never faked; unsafe requests are declined with an alternative
- Uploads: images (vision model), PDF, DOCX, TXT/MD/CSV/JSON/code. Attach button, drag & drop or paste
- Calendar: attach a Google Calendar export (.ics) or paste event lines; Santa reads and answers from them
- Image generation (FLUX.1-schnell, falls back to Stable Diffusion 3): image button, or just say "draw ..."
- Errors handled: retry button, automatic API-key failover on rate limits, timeouts
- Sound: looping Christmas background music; Santa's bells ring when he arrives and the music ducks so the bells stand out (🎵 button mutes the background music only; the bells always ring)
- UI: Santa speech/thinking bubbles, chat card / expanded / hidden, History, first-visit tutorial

## Tools used
Royalty-free music from the supplied audio files. Three.js, plain HTML/CSS/JS, Node.js http server, NVIDIA NIM APIs (chat, vision, image), pdf.js and mammoth (document reading).

## Limitations
- Needs internet and a valid NVIDIA key; image generation depends on the model being enabled for your key
- Older uploaded images are not re-sent on later turns (only the text/document content is kept); generated images are saved as thumbnails
- Documents are capped at ~12,000 characters each, 4 files per wish

## Originality
Built solo for the competition. No hard-coded answers: every reply is generated live by the model.
