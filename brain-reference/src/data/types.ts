// Only the shapes the 3D brain view reads. Trimmed from Dream Atlas.
export type Visibility = 'private' | 'circle' | 'public';

export type Dream = {
  id: string;
  date: string;
  dreamer: string;
  visibility: Visibility;
  title: string;
  summary: string;
  meaning: string;
  feeling: string;
  // One of five fixed labels. It picks the brain region and colour (through the first tag).
  theme: string;
  // Short phrases; dreams that share one get a gold dashed link in the brain.
  themes?: string[];
  from: string;
  for: string[];
  action: string[];
  timing: string;
  sensitive: boolean;
  tags: string[];
  people?: string[];
  places?: string[];
  interpretations: { by: string; text: string }[];
  naturalReading: string;
  outcome: string;
  fullText: string;
};

export type Thread = {
  id: string;
  title: string;
  summary: string;
  dreamIds: string[];
};

export type DreamMapItem = Dream & { kind: 'dream' };
export type ThreadMapItem = Thread & { kind: 'thread'; tags: string[] };
export type MapItem = DreamMapItem | ThreadMapItem;
