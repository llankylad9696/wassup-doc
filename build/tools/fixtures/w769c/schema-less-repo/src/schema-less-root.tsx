import React from "react";
import {Composition} from "remotion";
import {SchemaLessVisual} from "./visual";

const registrationDefaults = Object.freeze({title: "From registration", count: 7, accent: "#13579b"});

export const SchemaLessRoot: React.FC = () => (
  <Composition
    id="w769c-schema-less"
    component={SchemaLessVisual}
    width={80}
    height={45}
    fps={12}
    durationInFrames={24}
    defaultProps={registrationDefaults}
  />
);
