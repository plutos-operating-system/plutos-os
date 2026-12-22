// The library: one search box over title, artist and album (at most 100 characters,
// at most 100 songs back) and the songs it found. Searching works in any script, Tamil
// included. A song is drawn as text nodes; the page holds song numbers, never paths.
import { useEffect, useRef, useState } from "preact/hooks";
import { appCall } from "@plutos/app/appbridge";
import { clock, MAX_QUERY, type PlayerState, type SearchReply, type Song, words } from "./types";

const DEBOUNCE_MS = 250;

interface Props {
  generation: number;
  nowId: number | null;
  onPlayer(s: PlayerState): void;
  onError(text: string): void;
}

export function Library({ generation, nowId, onPlayer, onError }: Props) {
  const [query, setQuery] = useState("");
  const [songs, setSongs] = useState<Song[] | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(() => {
      appCall({ call: "music_search", args: { query } }).then(
        (r) => {
          if (mine === seq.current) setSongs((r as SearchReply).items);
        },
        (e: unknown) => {
          if (mine === seq.current) onError(words(e));
        },
      );
    }, query === "" ? 0 : DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, generation, onError]);

  const play = (s: Song) => {
    appCall({ call: "music_play", args: { track: s.id } }).then(
      (r) => onPlayer(r as PlayerState),
      (e: unknown) => onError(words(e)),
    );
  };

  return (
    <div class="mu-library">
      <input
        type="search"
        class="mu-search"
        aria-label="Search your music"
        placeholder="Search songs, artists, albums"
        maxLength={MAX_QUERY}
        value={query}
        onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
      />
      {songs === null ? (
        <p class="mu-hint">Looking…</p>
      ) : songs.length === 0 ? (
        <p class="mu-hint" role="status">
          {query === ""
            ? "No music yet. Songs in your Music folder show up here."
            : "Nothing matches that."}
        </p>
      ) : (
        <ul class="mu-songs" aria-label="Songs">
          {songs.map((s) => (
            <li key={s.id}>
              <button type="button" class="mu-song" aria-current={s.id === nowId} onClick={() => play(s)}>
                <span class="mu-song-title" dir="auto">
                  {s.title}
                </span>
                <span class="mu-song-sub" dir="auto">
                  {s.artist}
                  {s.artist && s.album ? " · " : ""}
                  {s.album}
                </span>
                <span class="mu-song-len">{clock(s.duration)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
