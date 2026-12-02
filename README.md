# KeepSnappy showcase: Bluesky

> **Unofficial fork** of [bluesky-social/social-app](https://github.com/bluesky-social/social-app) (MIT), imported from upstream 1.137.0 (96262a98f). Not affiliated with or endorsed by Bluesky. The upstream README follows below this section.

**Don't just ship it. Prove it's snappy.**

[KeepSnappy](https://keepsnappy.com) measures how fast a React Native app renders on real journeys (open a post, scroll a feed, search) and tells you in each pull request whether a change made it slower. This fork runs it on the Bluesky app, with real-looking pull requests that slow the app down on purpose, so you can see what it catches and what it leaves alone.

## The tour

1. **A regression KeepSnappy caught:** [#17 "Load profile feeds when their tabs mount"](https://github.com/KeepSnappy/bluesky-showcase/pull/17). It makes opening a profile render every feed tab up front. KeepSnappy reads it **Worse** at opening the profile, and the comment names the components that rendered longer.
2. **Its result page:** [the full KeepSnappy result for #17](https://keepsnappy.com/s/MAdCTyygJEvsRDIe3G-CYQ), with no account needed. Every PR comment links its own.
3. **The other caught regressions,** one per area of the app:
   - Feed scroll: [#15](https://github.com/KeepSnappy/bluesky-showcase/pull/15) ([result](https://keepsnappy.com/s/H7XcpPfDD72WfHz84onwoQ))
   - Search submit: [#12](https://github.com/KeepSnappy/bluesky-showcase/pull/12) ([result](https://keepsnappy.com/s/Xzcuz0SNTezm-QGT5MOGWQ))
   - Like and unlike: [#19](https://github.com/KeepSnappy/bluesky-showcase/pull/19) ([result](https://keepsnappy.com/s/fbJFlZmI7eejmhXFmJxuoA))
   - Going back from a profile to the post: [#26](https://github.com/KeepSnappy/bluesky-showcase/pull/26) ([result](https://keepsnappy.com/s/GNOtxXHKSXYtMdyEN9gppw))
4. **Changes that are fine stay quiet:** [#18](https://github.com/KeepSnappy/bluesky-showcase/pull/18) ([result](https://keepsnappy.com/s/SkEt_anOKl3zwI_fvWU1aw)) and [#23](https://github.com/KeepSnappy/bluesky-showcase/pull/23) ([result](https://keepsnappy.com/s/1-PbqqQuZ_lBk5CVRTNIzg)) are harmless refactors. KeepSnappy reads both **No change**.
5. **Main history:** recent upstream commits replayed on `main` one by one, each measured. They should read No change, except where a regression lands and where it is reverted. So far: 6 commits on a Samsung Galaxy S23 (4 No change; 2 Worse, both from the regression of #17, which lands on `main` in commit 4 and stays until its revert; [the regression landing on main reads Worse](https://keepsnappy.com/s/k9ceEuB-cq7DH_0XoQlxkw)), and on the iPhone simulator 3 commits with the e2e journey and 2 with the Appium journey (all No change). No commit raised a false alarm. The latest main results read No change: [on the simulator](https://keepsnappy.com/s/2i--sUM1N7_TaQzBrI1I6w) and [on the S23](https://keepsnappy.com/s/t8f6kBX8EubInPSXrmgBLA). More commits are coming.
6. **How it is measured:** the same journey written twice, once as an e2e test ([`showcase/e2e`](showcase/e2e), journey `tour-e2e`) and once as a plain WebdriverIO/Appium suite ([`showcase/wdio`](showcase/wdio), journey `tour-appium`). Both run against a local mock server ([`showcase/mock`](showcase/mock)) that answers from recorded data, so every run sees the same posts. Devices: an iPhone 17 Simulator (iOS 27.2) and a Samsung Galaxy S23 (Android 16). A pull request is judged against at least 3 measured sessions of `main`, each with 3 runs.

## What is not here yet

- The pull request comments were posted by hand for this launch. The automatic comment and check from CI come next.
- The pull requests were measured on the iPhone simulator only, and judged against `main` at 51038abc5, before the main history commits.
- Two places, the scrolls inside a post thread, read "Can't tell": React records render time there but no component renders, so there is nothing to compare.
- Prebuilt apps are not published yet.

---


# Bluesky Social App

Welcome friends! This is the codebase for the Bluesky Social app.

Get the app itself:

- **Web: [bsky.app](https://bsky.app)**
- **iOS: [App Store](https://apps.apple.com/us/app/bluesky-social/id6444370199)**
- **Android: [Play Store](https://play.google.com/store/apps/details?id=xyz.blueskyweb.app)**

## Development Resources

This is a [React Native](https://reactnative.dev/) application, written in the TypeScript programming language. It builds on the `atproto` TypeScript packages (like [`@atproto/api`](https://www.npmjs.com/package/@atproto/api)), which are also open source, but in [a different git repository](https://github.com/bluesky-social/atproto).

There is a small amount of Go language source code (in `./bskyweb/`), for a web service that returns the React Native Web application.

The [Build Instructions](./docs/build.md) are a good place to get started with the app itself.

The Authenticated Transfer Protocol ("AT Protocol" or "atproto") is a decentralized social media protocol. You don't *need* to understand AT Protocol to work with this application, but it can help. Learn more at:

- [Overview and Guides](https://atproto.com/guides/overview)
- [GitHub Discussions](https://github.com/bluesky-social/atproto/discussions) 👈 Great place to ask questions
- [Protocol Specifications](https://atproto.com/specs/atp)
- [Blogpost on self-authenticating data structures](https://bsky.social/about/blog/3-6-2022-a-self-authenticating-social-protocol)

The Bluesky Social application encompasses a set of schemas and APIs built in the overall AT Protocol framework. The namespace for these "Lexicons" is `app.bsky.*`.

## Contributions

> [!NOTE]
> While we do accept contributions, we prioritize high quality issues and pull requests. Adhering to the below guidelines will ensure a more timely review.

**Rules:**

- We may not respond to your issue or PR.
- We may close an issue or PR without much feedback.
- We may lock discussions or contributions if our attention is getting DDOSed.
- We're not going to provide support for build issues.

**Guidelines:**

- Check for existing issues before filing a new one please.
- Open an issue and give some time for discussion before submitting a PR.
- Stay away from PRs like...
  - Changing "Post" to "Skeet."
  - Refactoring the codebase, e.g., to replace React Query with Redux Toolkit or something.
  - Adding entirely new features without prior discussion. 

Remember, we serve a wide community of users. Our day-to-day involves us constantly asking "which top priority is our top priority." If you submit well-written PRs that solve problems concisely, that's an awesome contribution. Otherwise, as much as we'd love to accept your ideas and contributions, we really don't have the bandwidth. That's what forking is for!

## Forking guidelines

You have our blessing 🪄✨ to fork this application! However, it's very important to be clear to users when you're giving them a fork.

Please be sure to:

- Change all branding in the repository and UI to clearly differentiate from Bluesky.
- Change any support links (feedback, email, terms of service, etc) to your own systems.
- Replace any analytics or error-collection systems with your own so we don't get super confused.
- Replace the landing-screen illustration in `assets/illustrations/`. It is commissioned artwork licensed to Bluesky alone, and our MIT license does not cover it.
- Source your own UI icons. The glyph set in `assets/icons/` is licensed to us by a third party for our own use, and that license does not extend to you.
- Replace the Bluesky logo, app icons, and other brand assets. Our trademarks are not licensed with the code.

Please read [./ASSETS.md](./ASSETS.md) before you ship. Not every file in this repository is
covered by our MIT license — some of the artwork, icons, fonts, and brand assets are licensed to
us by third parties or are trademarks, and `ASSETS.md` says which ones and what to do about them.
That file is new. Its absence is why some forks have shipped assets they did not have rights to,
and that was our omission rather than theirs.

## Security disclosures

If you discover any security issues, please send an email to security@bsky.app. The email is automatically CC'd to the entire team and we'll respond promptly.

## Are you a developer interested in building on atproto?

Bluesky is an open social network built on the AT Protocol, a flexible technology that will never lock developers out of the ecosystems that they help build. With atproto, third-party integration can be as seamless as first-party through custom feeds, federated services, clients, and more.

## License (MIT)

See [./LICENSE](./LICENSE) for the full license, which covers the source code in this repository.

It does not cover every file. Certain images, icons, fonts, and brand assets are licensed to us
by third parties, or are trademarks, and are carved out — see [./ASSETS.md](./ASSETS.md). Required
third-party attribution notices are collected in [./NOTICE.md](./NOTICE.md).

Bluesky Social PBC has committed to a software patent non-aggression pledge. For details see [the original announcement](https://bsky.social/about/blog/10-01-2025-patent-pledge).

## P.S.

We ❤️ you and all of the ways you support us. Thank you for making Bluesky a great place!
