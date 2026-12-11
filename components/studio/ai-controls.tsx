import React, { useState } from 'react';
import AiModesBar, { type Modes } from './ai-modes-bar';
import AiPauseBar from './ai-pause-bar';
import TrimStrengthBar from './trim-strength-bar';
import DailyLimitBar from './daily-limit-bar';

/** The AI control lines on the Footage screen, sharing one set of facts. */
export default function AiControls(): React.ReactElement {
  const [modes, setModes] = useState<Modes | null>(null);
  const [held, setHeld] = useState(false);
  return (
    <>
      <AiPauseBar modes={modes} held={held} />
      <AiModesBar onModes={setModes} />
      <DailyLimitBar onHeld={setHeld} />
      <TrimStrengthBar />
    </>
  );
}
