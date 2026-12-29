# Ubuntu Porting Brief — AI Sign & Ad Studio

## Product intent

Build on this project; do not replace it with a generic text-to-image demo. The product is an Arabic-first, local desktop workflow for designers and print shops: create or import an image, edit Arabic/English text, adjust/enhance it, prepare a print-sized raster export, and keep original plus derived versions in a local library. It also contains separate curated directories of design tools and image sources. Their cards are outbound links with brief access/license notes; they are not integrated search/download APIs.

The application should remain approachable for print-shop users, disclose paid/free/API-quota distinctions, keep source images unchanged, and state that AI enhancement can invent plausible detail. Preserve Arabic RTL as a core requirement.

## Repository and stack

- Repository: `AI-STUDIO-NEW` (existing Git remote is referenced in the conversation/repository hosting; use the current clone's configured `origin`).
- Frontend: React + TypeScript + Vite.
- Backend: TypeScript + Fastify (`server/index.ts`), local API on port 4391; Vite UI on port 5391.
- Run scripts: `npm install`, `npm run dev`; checks: `npm run build:server`, `npm run build`, `npm test`.
- Catalog extension point: `src/resourceCatalog.ts`; UI: `src/ResourceDirectories.tsx`.
- User/runtime state belongs in `data/`, which is local and excluded from version control. Do not copy Windows executables, downloaded models, or user library images into the Ubuntu source repository.

## Current behavior to preserve

1. Image creation route and configurable inference-step choices (12/18/24/28), with validation on both UI and API.
2. Local SD 1.5 FP16 / `stable-diffusion.cpp` setup and generation flow.
3. Local library, importing, non-destructive derived copies, image text editing, color adjustments, and print-size/DPI export controls.
4. Optional local Real-ESRGAN NCNN Vulkan upscaling (2×/4×; current Windows bundle is version v0.2.5.0) with a 24-megapixel result cap.
5. Arabic/RTL navigation and independent tool/image-source directories with license notes.

Keep endpoint behavior stable where practical, especially `/api/generation/check`, `/api/generation/local`, `/api/upscaler/status`, `/api/upscaler/install`, and `/api/upscale`.

## Windows-only work that blocks a direct Ubuntu run

The current server invokes `powershell.exe` and `dxdiag.exe` to discover GPU/VRAM and uses PowerShell `Expand-Archive`, Windows release assets, and `.exe` paths. These operations need platform adapters, not a superficial UI change.

Suggested implementation sequence:

1. Separate platform detection from API routes. Implement Windows and Linux adapters; do not assume a GPU can be identified on every host. On Linux, detect device/vendor/VRAM using reliable available tools and fall back safely when they are missing.
2. Select official Linux assets for `stable-diffusion.cpp` and Real-ESRGAN NCNN Vulkan, verify archive names/checksums where published, and unpack Linux `.tar.*` assets without relying on PowerShell.
3. Check Vulkan loader/driver availability and document AMD/NVIDIA prerequisites. Do not claim all GPUs work just because the binary starts.
4. Keep model downloads and user files inside ignored `data/`; preserve resumable downloads, validation, timeouts, and clear status messages.
5. Preserve the REST contracts and Arabic messages; gate Windows-only endpoints or give actionable Linux-specific errors while the adapter is incomplete.
6. Run server/frontend builds and tests on Ubuntu, add platform-adapter tests (mock hardware command outputs), then do a real GPU generation and upscale smoke test on a known Linux driver stack.

## Printing and licensing cautions

The print helper creates a raster image at selected dimensions/DPI with basic bleed support. It is not a full prepress pipeline and does not currently guarantee PDF/X, CMYK separation, ICC handling, or crop marks. Keep this limitation visible and confirm deliverables with the print shop. AI upscaling can hallucinate details; users must review output before production. The resource directory is informational; users must verify the source item's current license and any model/property/trademark rights.
