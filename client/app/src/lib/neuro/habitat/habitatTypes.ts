export type OrganismSpecies = 'DROSOPHILA' | 'C_ELEGANS' | 'ANT' | 'HUMAN_NEOCORTEX' | 'GRAVITY_SENTINEL';

export type OrganismMood =
  | 'HUNGRY'
  | 'CURIOUS'
  | 'VIGILANT'
  | 'ENERGETIC'
  | 'PLAYFUL'
  | 'ZEN'
  | 'COMPETITIVE'
  | 'SERENITY'
  | 'TRANSCENDENCE'
  | 'DREAMING';

export interface CognitiveThoughtEntry {
  id: string;
  species: OrganismSpecies;
  name: string;
  thought: string;
  mood: OrganismMood;
  timestamp: number;
}
