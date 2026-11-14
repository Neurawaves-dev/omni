# Research notes, 2026-11-14

Collected before the spec was written. Each item names its source. Where a claim was not verified, it says so.

## What works for motion made by Opus 5.5 and Fable 5.2

- **A layered brief:** role, objective, format, story structure, art direction, motion language, negative direction (banned clichés), technical constraints and a QA loop. The QA loop is described as the highest-value addition. Source: [aiidelist, Opus 5.5 motion design](https://aiidelist.com/blog/opus-5-5-motion-design).
- **Workflow:** storyboard first, render a still per scene, inspect hierarchy, spacing, clipping, color and type, revise, then render the whole piece. Same source, and a Medium write-up that also recommends feeding 1 or 2 reference videos.
- **Rhythm rules** from successful prompts: something meaningful changes every 1 to 2 seconds, no dead time longer than half a second, and key events land on the beat (120 BPM in the example). Same source.
- **Banned clichés:** random particle bursts, excessive glow, lens flares, gradients with no reason, RGB split, constant camera shake, bouncy easing everywhere, meaningless 3D rotation, generic SaaS illustrations. Same source.
- **Determinism:** time-driven animation, no unseeded randomness, no state that depends on playback history. Same source. Libraries driven by the wall clock break frame capture unless they are paused and seeked every frame; HyperFrames does this for GSAP and Remotion does not. Source: [Bin Liu on X](https://x.com/liu8in/article/2046337462604279828).
- **Self-review at scale:** Fable 5.2 checked all 1,560 frames of the film HOUNDKEEPER for feet sliding, the camera ending up inside a body, and the logo covering heads or subtitles, then fixed jagged shadows before the final render. Its first cut took under four hours: 2:42, 64 shots, a WebGL world and a soundtrack synthesized in code. Later rounds added skeletons and a footstep planner. A frame sheet was sent after each version so a person could give notes in plain words. The 4K master rendered in under two minutes. Source: [Higgsfield](https://higgsfield.ai/@higgsfield.studio/blogs/houndkeeperfable-5-2-made-an-animated-short-entirely-in-code).
- **One continuous idea:** in a comparison, Fable 5.2's strongest piece was one 19-second tracking shot with no cuts, while Sonnet joined three metaphors with identical wipes. Source: [iArt](https://www.iart.ai/blog/fable-5-2-motion-graphics).
- **Launch-week format:** a 15-second showreel from a one-line prompt. 64 motion pieces passed 100 likes on X during the Opus 5.5 launch week. Source: [Revid](https://www.revid.ai/claude-motion-graphics).
- **Raw code by default:** one creator noted that Claude Code with Opus 5.5 tends to write raw code (SVG, canvas, three.js) instead of reaching for a framework. Source: a YouTube walkthrough, not verified further.

## Prior art

- **Remotion:** React-based, with agent skills. Free for up to 3 employees, paid above that.
- **HyperFrames:** by HeyGen, Apache-2.0, HTML with seekable animations, about 79K stars, 20 agent skills, local, Docker, Lambda and cloud renders. It and Remotion publish no speed benchmarks. Sources: GitHub; [Wireflow](https://www.wireflow.ai/blog/hyperframes-vs-remotion).
- **Claude Motion:** Anthropic's code-driven explainer animations in claude.ai, with an editor and MP4 export. Launched Oct 8, 2026, in beta for Team and Enterprise plans. Source: [Claude Help Center](https://support.claude.com/en/articles/17454997-get-started-with-claude-motion).
- **Diffusion Studio:** an open-source (MPL-2.0) video editor for agents with a CLI and skills, built on WebCodecs and WebGPU. Open-sourced Aug 28, 2026.
- **html-video** (Apache-2.0, pluggable engines), **VEED OpenEdit** (agent editing pipeline, closed renderer).
- **AI whiteboard tutors that talk and draw:** Aristotle, StudySim's Visual Tutor, and a 2026 comparison listing more. Paper on speech-synchronized whiteboard video generation: [arXiv 2603.25870](https://arxiv.org/pdf/2603.25870). No open kit found that pins canvas actions to spoken words both live and in rendered video.
- **Progressive disclosure for agents:** exposing tools as files loaded on demand cut one workflow from 150,000 tokens to 2,000. Source: [Anthropic](https://www.anthropic.com/research/code-execution-with-mcp).

## Models

- **Muse Ember** (`muse-ember-1.0`, Meta, released Nov 9, 2026). Input: text, images, audio, video and PDF per Meta and OpenRouter (Artificial Analysis lists text and image only). 1M context, 512K output. Pricing: $0.10 input, $0.004 cached input, $0.50 output per million tokens. Artificial Analysis measured about 450 output tokens a second, with 4.8 s to the first token at max effort. Effort levels run from `minimal` to `max`, per a reseller's API reference. Not measured: time to first token at `minimal`, and audio and video limits.
- **Cloudflare:** serves Ember as `meta/muse-ember-1.0` (third-party, zero data retention, Responses and Chat Completions). Third-party models are billed from AI Gateway credits (5% fee on purchase) or a stored provider key, not from the free neurons. Both Workers plans get 10,000 free neurons a day, and Paid bills $0.011 per 1,000 beyond that. The free neurons cover Cloudflare-hosted open models: about 330,000 output tokens a day of Llama 3.2 3B. Cloudflare's page shows no image, audio or video input fields for Ember; untested.
- **Fable 5.2** (`claude-fable-5-2`, Anthropic, Nov 9, 2026): $8 input and $40 output per million tokens. Not in Kiro's model list as of Nov 14, so it can only be an optional runtime model.
- **Kiro subagent models available:** Opus 5.5, Sonnet 5.5, Haiku 5.5, GPT-5.6 Sol, Terra and Luna, Grok 4.7, GLM-5, Qwen3 Coder Next, DeepSeek 3.2, MiniMax M2.5 and older Claude models.
- **Speed claims:** Taalas reportedly does about 17,000 tokens a second for one user, but only for Llama 3.1 8B, which is built into the chip. On the same model Cerebras does about 2,000 and Groq about 600. Inception claims 1,107 for Mercury 2.5. Etched's 500,000 is a whole 8-chip server shared by many users. Narration needs only about 3 to 4 tokens a second, so the bottleneck is the delay before the first word.

## Platforms

- **X:** pay-per-use since Feb 2026: $0.015 per post, $0.20 per post with a link, $0.005 per post read, no free tier for new developers. Its automation rules ban duplicate or near-duplicate posts across accounts you run.
- **Reddit:** since Nov 2025, new API clients need approval under the Responsible Builder Policy. In Oct 2025 Reddit sued Perplexity, SerpApi, Oxylabs and AWMProxy for taking Reddit content out of Google search results.
- **TikTok:** until an app is audited, every post is private (SELF_ONLY), at most 5 users can post in 24 hours, and the accounts must be private. The API has an `is_aigc` flag.
- **YouTube:** uploads from unaudited API projects created after July 28, 2020 are locked to private.
- **LinkedIn:** posting to your own profile is self-serve (`w_member_social`); company pages need review.
- **Instagram:** only test accounts listed in the app work until app review.
- **Bluesky:** no review, per a 2026 API comparison.
- **Tavily search** supports domain include and exclude filters, start and end dates, a news topic, a country boost, full page content and up to 5 queries per call (checked in the CLI).

## Dev machine

- KDE Plasma 6.7.4 on Wayland, with the RemoteDesktop, ScreenCast, Screenshot and InputCapture portals. xdotool only reaches X11 apps there. OBS 32.2.2 with the websocket plugin is installed.
- Kiro Crew's computer use has no Linux driver yet, per its docs.
