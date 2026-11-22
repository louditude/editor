export interface ProjectMeta {
  artist: string;
  title: string;
  album: string;
  year: string;
  seconds: string;
  credits: string;
  version: string;
  lights: ProjectLights;
}

export interface AudioTrack {
  file: File | Blob | null;
  description: string;
}

export interface SheetImage {
  image: Blob | null;
  width: number;
  height: number;
}

export interface InstrumentPreset {
  name: string;
  code: string;
  timestamps: Array<number>;
  /** Integrated loudness (LUFS) of the loudness source over the preset's zones; written at save, absent without a stem. */
  loudness?: number;
}

export interface InstrumentTrack {
  name: string;
  type: number;
  notes: Array<any>;
  notesOriginal: Array<any>;
  sheets: Array<SheetImage>;
  tuning: Array<number>;
  hz: number;
  capo: number;
  difficulty: number;
  /** Indices of project audio tracks linked to this instrument (manifest uses `audioIds`). */
  audioIds: number[];
  presets: Array<InstrumentPreset>;
  measures: Array<number>;
  /** Tracks of its score file the part was made from (manifest `scoreTracks`). */
  scoreTracks?: number[];
  /** Name of the score file the part was made from (manifest `scoreFile`); null / absent = the song's first. */
  scoreFile?: string | null;
}

/** One light block of a channel (docs/formats/lighting.md). */
export interface LightBlock {
  start: number;
  /** null = to the end of the song */
  end: number | null;
  color: string;
  source: string;
  source_param: string;
  brightness: number;
  /** Seconds to come in from the block right before (from dark after a gap) */
  fade: number;
}

export interface LightTrack {
  blocks: Array<LightBlock>;
}

export interface ProjectLights {
  palette: Array<string>;
  primary: LightTrack;
  secondary: LightTrack;
  accent: LightTrack;
}

export interface SyncPoint {
  start: number;
  reg?: any;
}

export interface ProjectSaveObject {
  manifestMeta: ProjectMeta;
  audios: Array<string>;
  instruments: Array<any>;
  _beats: Array<any>;
  _beatsOriginal: Array<any>;
  _multiSyncPoints: Array<SyncPoint>;
  /** The song's first score file; parts without `scoreFile` were made from it. */
  scoreFileName: string | null;
}

export type { ProjectMeta as ProjectMetaType };
