// All ids are iRail's without the "BE.NMBS." prefix. All moments are unix seconds,
// as scheduled: delays are always separate, in whole minutes, never negative.
// A walk between stations is a Leg with type 'WALK' and trainId ''.
// A stop where only the arrival or only the departure is cancelled has null there and
// is not `cancelled`: the train still calls.

export interface StationRef { id: string; name: string }
export interface BoardEntry { trainId: string; trainName: string; other: StationRef; time: number; delayMin: number; platform: string | null; cancelled: boolean }
export interface TrainStop { station: StationRef; arrival: number | null; departure: number | null; arrivalDelayMin: number; departureDelayMin: number; platform: string | null; cancelled: boolean }
export interface Train { id: string; name: string; type: string; stops: TrainStop[] }
export interface Leg { trainId: string; trainName: string; type: string; direction: string; from: StationRef; to: StationRef; departure: number; arrival: number; departureDelayMin: number; arrivalDelayMin: number; departurePlatform: string | null; arrivalPlatform: string | null; cancelled: boolean; stops: StationRef[] }
export interface Journey { departure: number; arrival: number; durationMin: number; changes: number; legs: Leg[] }
export interface Fetched<T> { data: T; fetchedAt: number; stale: boolean }

/** A station as in map-meta.json. Its position there is the engine's station index. A higher rank is a busier station. */
export interface StationMeta { id: string; name: string; altNames: string[]; lat: number; lon: number; onMap: boolean; rank: number }
