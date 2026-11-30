// Universal Stub for ExpoFontLoader when native module is missing (e.g. Expo Go on iOS)
const ExpoFontLoaderShim = {
  getLoadedFonts(): string[] {
    return [];
  },
  async loadAsync(_name: string, _uri: string): Promise<void> {
    return Promise.resolve();
  },
  async loadFontFamilyAsync(_fontFamily: string, _faces: any[]): Promise<void> {
    return Promise.resolve();
  },
  async unloadAllAsync(): Promise<void> {
    return Promise.resolve();
  },
  async unloadAsync(_fontFamily: string, _options?: any): Promise<void> {
    return Promise.resolve();
  },
  isLoaded(_fontFamily: string): boolean {
    return true;
  },
  getServerResources(): string[] {
    return [];
  },
  getServerResourceDescriptors(): any[] {
    return [];
  },
};

export default ExpoFontLoaderShim;
