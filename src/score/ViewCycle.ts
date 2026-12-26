export type View = 'first' | 'third';

/**
 * The view button (C, Y on the pad, the view key on a phone) steps through four ways to ride:
 *
 *   own eyes, nothing on screen  ->  own eyes with the points  ->  from behind, nothing on screen  ->  from behind with the points  ->  ...
 *
 * So one press either brings the points up in the view you are in, or moves to the other view with
 * a clear screen. The names of tricks standing on the mountain stay in all four: they are no screen text,
 * and have their own switch in the settings. In the headset "from behind" is the drone view. Scoring goes on either way.
 */
export function uiAfterPress(ui: boolean): boolean {
  return !ui;
}

export function viewAfterPress(view: View, ui: boolean): View {
  return ui ? (view === 'first' ? 'third' : 'first') : view;
}
