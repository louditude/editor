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
}

export interface LightTimelineEntry {
  time: number;
  source: string;
  source_param: string;
  brightness: number;
}

export interface LightTrack {
  color: string;
  color_timeline: Array<LightTimelineEntry>;
}

export interface ProjectLights {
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
}

export type { ProjectMeta as ProjectMetaType };
