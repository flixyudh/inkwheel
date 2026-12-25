type T = (key: string, def: string) => string;

/** Short flavour lines per slot (two each); an item picks one by its id so neighbours read differently. */
export function flavorLines(t: T): Record<string, string[]> {
  return {
    rider: [t('flavor.rider.0', 'A fearless racer who never lifts the pen.'), t('flavor.rider.1', 'Small paws, big finish-line dreams.')],
    vehicle: [t('flavor.vehicle.0', 'Built for one thing: carrying your wheel to the flag.'), t('flavor.vehicle.1', 'Odd to look at, hard to catch.')],
    ink: [t('flavor.ink.0', 'The line you draw is the wheel you ride.'), t('flavor.ink.1', 'Every stroke leaves its own mark on the track.')],
    trail: [t('flavor.trail.0', 'Leaves a shimmering trace for everyone behind you.'), t('flavor.trail.1', 'Where you roll, the track remembers.')],
    burst: [t('flavor.burst.0', 'Pops at every checkpoint and every finish.'), t('flavor.burst.1', 'A little fireworks show, just for you.')],
    emote: [t('flavor.emote.0', 'Say it without chatting. Works in every race.'), t('flavor.emote.1', 'Show the lobby exactly how you feel.')],
    pose: [t('flavor.pose.0', 'Strike it on the podium.'), t('flavor.pose.1', 'The finish-line move everyone remembers.')],
    frame: [t('flavor.frame.0', 'A border worthy of your profile picture.'), t('flavor.frame.1', 'Frame your face, flex your style.')],
    banner: [t('flavor.banner.0', 'Hang it behind your name for all to see.'), t('flavor.banner.1', 'Your colours, flying on your profile.')],
  };
}
