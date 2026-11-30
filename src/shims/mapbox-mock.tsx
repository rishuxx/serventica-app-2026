import React, { forwardRef, useImperativeHandle, useEffect } from 'react';
import { View } from 'react-native';

// Forward-ref mock for MapView that triggers loading callbacks automatically
const MockMapView = forwardRef((props: any, ref) => {
  useImperativeHandle(ref, () => ({
    getCoordinateFromView: () => Promise.resolve([0, 0]),
    getPointInView: () => Promise.resolve({ x: 0, y: 0 }),
    getVisibleBounds: () => Promise.resolve([[0, 0], [0, 0]]),
    setSourceVisibility: () => {},
    takeSnap: () => Promise.resolve(''),
    queryRenderedFeaturesAtPoint: () => Promise.resolve([]),
    queryRenderedFeaturesInRect: () => Promise.resolve([]),
  }));

  useEffect(() => {
    // Notify parent component that map has finished loading
    if (props.onDidFinishLoadingMap) {
      props.onDidFinishLoadingMap();
    }
    if (props.onDidFinishLoadingStyle) {
      props.onDidFinishLoadingStyle();
    }
  }, []);

  return <View {...props} />;
});

// Forward-ref mock for Camera providing setCamera, zoomTo, fitBounds, etc.
const MockCamera = forwardRef((props: any, ref) => {
  useImperativeHandle(ref, () => ({
    setCamera: (_config: any) => {},
    zoomTo: (_zoom: number, _duration?: number) => {},
    fitBounds: (_ne: any, _sw: any, _padding?: any, _duration?: number) => {},
    moveTo: (_coordinates: any, _duration?: number) => {},
    flyTo: (_coordinates: any, _duration?: number) => {},
  }));

  return <View {...props} />;
});

const MockComponent = forwardRef((props: any, ref) => {
  useImperativeHandle(ref, () => ({}));
  return <View {...props} />;
});

const MapboxGL: any = {
  setAccessToken: () => {},
  getAccessToken: () => Promise.resolve(''),
  setWellKnownTileServer: () => {},
  setTelemetryEnabled: () => {},
  setConnected: () => {},
  clearData: () => Promise.resolve(),
  removeCustomHeader: () => {},
  addCustomHeader: () => {},
  
  MapView: MockMapView,
  Camera: MockCamera,
  UserLocation: MockComponent,
  PointAnnotation: MockComponent,
  MarkerView: MockComponent,
  Callout: MockComponent,
  ShapeSource: MockComponent,
  VectorSource: MockComponent,
  RasterSource: MockComponent,
  RasterDemSource: MockComponent,
  ImageSource: MockComponent,
  FillLayer: MockComponent,
  FillExtrusionLayer: MockComponent,
  LineLayer: MockComponent,
  CircleLayer: MockComponent,
  SymbolLayer: MockComponent,
  RasterLayer: MockComponent,
  BackgroundLayer: MockComponent,
  HeatmapLayer: MockComponent,
  SkyLayer: MockComponent,
  Terrain: MockComponent,
  Atmosphere: MockComponent,
  Viewport: MockComponent,
  LocationPuck: MockComponent,
  Images: MockComponent,
  Image: MockComponent,
  Models: MockComponent,
  ModelLayer: MockComponent,
  Light: MockComponent,
  CustomLocationProvider: MockComponent,
  Annotation: MockComponent,
  StyleImport: MockComponent,

  StyleURL: {
    Street: 'mapbox://styles/mapbox/streets-v12',
    Dark: 'mapbox://styles/mapbox/dark-v11',
    Light: 'mapbox://styles/mapbox/light-v11',
    Outdoors: 'mapbox://styles/mapbox/outdoors-v12',
    Satellite: 'mapbox://styles/mapbox/satellite-v9',
    SatelliteStreet: 'mapbox://styles/mapbox/satellite-streets-v12',
    TrafficDay: 'mapbox://styles/mapbox/navigation-day-v1',
    TrafficNight: 'mapbox://styles/mapbox/navigation-night-v1',
  },
  UserTrackingMode: {},
  InterpolateCodes: {},
  OfflinePackDownloadState: {},
  LineJoin: {},
  StyleSource: {},
  TileServers: {},
  locationManager: {
    start: () => {},
    stop: () => {},
    addListener: () => {},
    removeListener: () => {},
  },
  offlineManager: {
    createPack: () => Promise.resolve(),
    deletePack: () => Promise.resolve(),
    getPacks: () => Promise.resolve([]),
  },
  snapshotManager: {
    takeSnap: () => Promise.resolve(''),
  },
  Logger: {
    sharedInstance: () => ({
      start: () => {},
      stop: () => {},
    }),
  },
};

export default MapboxGL;
export const {
  MapView,
  Camera,
  UserLocation,
  PointAnnotation,
  MarkerView,
  Callout,
  ShapeSource,
  VectorSource,
  RasterSource,
  RasterDemSource,
  ImageSource,
  FillLayer,
  FillExtrusionLayer,
  LineLayer,
  CircleLayer,
  SymbolLayer,
  RasterLayer,
  BackgroundLayer,
  HeatmapLayer,
  SkyLayer,
  Terrain,
  Atmosphere,
  Viewport,
  LocationPuck,
  Images,
  Image,
  Models,
  ModelLayer,
  Light,
  CustomLocationProvider,
  Annotation,
  StyleImport,
  StyleURL,
  UserTrackingMode,
  InterpolateCodes,
  OfflinePackDownloadState,
  LineJoin,
  StyleSource,
  TileServers,
  locationManager,
  offlineManager,
  snapshotManager,
  Logger,
  setAccessToken,
  getAccessToken,
  setWellKnownTileServer,
  setTelemetryEnabled,
  setConnected,
  clearData,
  removeCustomHeader,
  addCustomHeader,
} = MapboxGL;
