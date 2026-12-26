# brain-reference

The 3D brain view from Dream Atlas, copied as a starting point for a new project. Sample data only: ten invented dreams and one invented thread, with the interpretations, naturalReading and meaning fields emptied.

## What is here

- `src/components/BrainGraph.tsx`: the React component (react-force-graph-3d plus three.js). Tuning lives in `GRAPH_CONFIG`.
- `src/components/BrainModel.ts`: loads `public/brain.glb` and samples its surface into points and regions.
- `src/components/cameraLimits.ts`: zoom limits, kept apart so they can be tested without WebGL.
- `src/components/dotSelection.ts`: click and hover selection of dots.
- `src/components/themeLinks.ts`: links between dreams that share a theme.
- `src/data/types.ts`, `dreams.json`, `threads.json`: the data shapes and sample data.
- `docs/brain-anatomy.md`: how regions map onto the model.

This is not a runnable app on its own. It needs a React 19 + Vite project with these packages (versions as used in Dream Atlas): `react@19.1.0`, `react-dom@19.1.0`, `three@^0.186.1`, `@types/three@^0.186.0`, `react-force-graph-3d@^1.29.2`. Serve `brain.glb` from the site root.

## Attribution

Brain model: 'Low-Poly Human Brain Model' by moaazzizo123 (https://sketchfab.com/moaazzizo123), licensed under CC BY 4.0 (http://creativecommons.org/licenses/by/4.0/). Source: https://sketchfab.com/3d-models/low-poly-human-brain-model-781330cf8c6e40508f0de62e2fef8dec

Keep this attribution in any project that ships the model.
