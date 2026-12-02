# Agent Notes

## Frontend stack

- Use the Solid Glass component library before writing a bespoke control or floating layer. The adapted shadcn/ui + Base UI components live in `packages/web/src/components/ui/`, and the Solid Glass theme is `packages/web/src/app/solid-glass.css` (entry: `packages/web/src/app/ui.css`). `packages/web/src/components/chatInput/ModelPicker.tsx` is the reference usage.
- Use `lucide-react` icons only, wrapped through `packages/web/src/components/base/lucide.tsx` / `icons.tsx` / `icons-extra.tsx` so they keep the 16px grid and 1.5px stroke.
- Use `@animate-ui/react` for motion: `useMotionTokens`, `useShouldReduceMotion`, and its spring/transition tokens. Every animation keeps a `prefers-reduced-motion` fallback.

## Verification

- Never run the E2E suite with high concurrency. More than 4 concurrent Playwright workers exhausts memory and crashes Chromium (`Target crashed`); run the full suite with `--workers=2` (at most 4), and run only the affected spec files for a narrow change.