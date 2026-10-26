import React from "react";
import {Composition, registerRoot} from "remotion";
import {z} from "zod";

const propsSchema = z.object({caption: z.string(), score: z.number()}).strict();
const evaluatedDefaults = Object.freeze({caption: "Second registered entry", score: 13});
const SecondVisual: React.FC<{caption: string; score: number}> = ({caption, score}) => <div>{caption} {score}</div>;
const SecondRoot: React.FC = () => <Composition id="w769c-schema-less" component={SecondVisual}
  width={64} height={36} fps={10} durationInFrames={20} schema={propsSchema} defaultProps={evaluatedDefaults} />;

registerRoot(SecondRoot);
