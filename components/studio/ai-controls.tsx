import React, { useState } from 'react';
import AiModesBar, { type Modes } from './ai-modes-bar';
import AiPauseBar from './ai-pause-bar';

/** The two AI control lines on the Footage screen, sharing one set of choices. */
export default function AiControls(): React.ReactElement {
  const [modes, setModes] = useState<Modes | null>(null);
  return (
    <>
      <AiPauseBar modes={modes} />
      <AiModesBar onModes={setModes} />
    </>
  );
}
