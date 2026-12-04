import React from 'react';
import NeuralLoading from './Chat/NeuralLoading';

/**
 * DoeraFullScreenLoader
 * Re-exports the 3D Neural Particle-Mesh Loader (Image 2 - Third Phone reference)
 * Zero artificial delay, context-aware intelligence messaging.
 */
const DoeraFullScreenLoader = ({
  isLoading,
  progress,
  onCancel,
}) => {
  return (
    <NeuralLoading
      isLoading={isLoading}
      mode="full"
      statusText=""
      subText=""
      progress={progress}
      onCancel={onCancel}
    />
  );
};

export default DoeraFullScreenLoader;
