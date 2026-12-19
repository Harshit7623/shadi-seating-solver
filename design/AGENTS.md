<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project architecture
- The interactive venue uses native three.js with the `3d-game` skill, preserving geometry from the supplied HTML reference. Before any change to its rendering or performance, read that skill. Why: scene flicker, freezes and lag require rendering-specific checks.
- Keep venue rendering in `src/venue` and client-safe seating data in plain TypeScript; React owns planning controls. Why: UI changes must not recreate the WebGL renderer.
- Candidate plans for late RSVPs come from the pure `proposeCandidate` function in `src/venue/candidate.ts`; the UI and the 3D scene only read its result. Why: a remote solver can replace the in-browser example by returning the same shape.
- This is a frontend demonstration, with session-only example plans and no live optimization service. Why: the hackathon request is for a 3D frontend, not a production solver or stored plans.
