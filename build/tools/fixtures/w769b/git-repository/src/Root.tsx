import React from "react";
import {Composition} from "remotion";
import {z} from "zod";
import {DeterministicVisual} from "./deterministic";
import {RandomVisual} from "./random";

export const deterministicPropsSchema = z.object({
  label: z.string(),
  frames: z.number().int().min(1).max(3),
}).strict();

export const randomPropsSchema = z.object({}).strict();

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="fixture-dynamic"
      component={DeterministicVisual}
      width={48}
      height={32}
      fps={2}
      durationInFrames={2}
      defaultProps={{label: "Stable", frames: 2}}
      schema={deterministicPropsSchema}
      calculateMetadata={({props}) => ({durationInFrames: props.frames})}
    />
    <Composition
      id="fixture-random"
      component={RandomVisual}
      width={48}
      height={32}
      fps={2}
      durationInFrames={2}
      defaultProps={{}}
      schema={randomPropsSchema}
    />
  </>
);
