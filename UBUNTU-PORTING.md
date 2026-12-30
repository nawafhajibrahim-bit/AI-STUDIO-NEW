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
6. Local Arabic OCR with Nuqta-Arabic-OCR 4B and 0.8B GGUF models through the official llama.cpp CPU or Vulkan runtime. Model inference and PDF page rendering must remain local; verify downloaded model/runtime SHA-256 checksums.
7. Local background removal with BiRefNet and BiRefNet Lite ONNX models through `onnxruntime-node` (MIT), producing transparent PNGs at original resolution with optional guided-filter edge refinement and library preservation. Model downloads stay local and SHA-256 checked.

Keep endpoint behavior stable where practical, especially `/api/generation/check`, `/api/generation/local`, `/api/upscaler/status`, `/api/upscaler/install`, and `/api/upscale`.

## Linux implementation and validation still required

The server now has platform helpers in `server/platform.ts` for GPU discovery, binary names, release asset selection, archive extraction, and executable permissions. These code paths are not proof that every Linux distribution, GPU, or driver is supported. In particular, actual engine/upscaler releases, Vulkan runtime dependencies, and hardware inference still need validation on each supported target.

Before advertising Linux support:

1. Verify the official Linux release assets and their archive layout for `stable-diffusion.cpp`, Real-ESRGAN NCNN Vulkan, and llama.cpp; check published checksums where available.
2. Document and test Vulkan loader/driver prerequisites for the target AMD/NVIDIA/Intel hardware. Do not claim compatibility solely because the binary starts.
3. Keep model downloads and user files inside ignored `data/`; preserve resumable downloads, validation, timeouts, and actionable status messages.
4. Preserve the REST contracts and Arabic messages, and return platform-specific guidance when a required asset or dependency is unavailable.
5. Run server/frontend builds and tests on Ubuntu, then do real GPU generation, upscale, Nuqta OCR, and BiRefNet background-removal smoke tests on a known Linux driver stack.

## Printing and licensing cautions

The print helper creates a raster image at selected dimensions/DPI with basic bleed support. It is not a full prepress pipeline and does not currently guarantee PDF/X, CMYK separation, ICC handling, or crop marks. Keep this limitation visible and confirm deliverables with the print shop. AI upscaling can hallucinate details; users must review output before production. The resource directory is informational; users must verify the source item's current license and any model/property/trademark rights.
