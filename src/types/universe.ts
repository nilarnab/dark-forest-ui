export interface Curve {
  type?: 'ELLIPSE' | 'STRAIGHT_LINE' | string
  eccentricity: number
  focus1?: string
  major_axis: number
  minor_axis?: number
  rotation: number
  valid_till?: number
  valid_from?: number
  motion_type?: 'INTERSTELLAR_ELLIPSE' | 'ORBIT' | string
  centre?: { x?: number; y?: number }
  basis_u?: { x?: number; y?: number }
  basis_v?: { x?: number; y?: number }
  phase_start?: number
  phase_end?: number
  phase?: number
  phase_updated_at?: number
  velocity?: number
  speed_boost?: number
  speed_ramp_seconds?: number
  direction?: number
  start_location?: { x?: number; y?: number }
  direction_vector?: { x?: number; y?: number }
  arrival_location?: { x?: number; y?: number }
  arc_length?: number
  dotted?: boolean
  active?: boolean
}

export interface UniverseObject {
  curves?: Curve[] | Record<string, Curve>
  type?: string
  owner?: string | null
  sub_type?: string
  life?: number
  max_life?: number
  blast_impact?: number
  border_radius?: number
  x?: number
  y?: number
  location?: { x?: number; y?: number }
  position?: { x?: number; y?: number }
  objects?: Record<string, AttachedObject>
  maneuver_blocked_till?: number
  hit_radius?: number
  source_objectid?: string
  client_shot_id?: string
  delete_at?: number
  death_blast_radius?: number
  death_blast_damage?: number
  death_blast_at?: number
  death_blast_resolved?: boolean
  show_blast_radius?: boolean
}

export interface AttachedObject {
  type?: string
  radius?: number
  velocity?: number
  range?: number
  cooldown_seconds?: number
  last_fired_at?: number
  [property: string]: unknown
}

export interface Universe {
  name?: string
  creator_id?: string
  active?: boolean
  career?: boolean
  darkforest?: boolean
  career_level?: number
  career_state?: {
    current_step?: string
    status?: string
    tutorial_step?: number
    radio_tutorial_step?: number
    radio_tutorial_activated_at?: number
    radio_bearings_at?: number
    tutorial_intermission?: boolean
    tutorial_intermission_started_at_ms?: number
    enemy_contact_tutorial_step?: number
    enemy_contact_ship_id?: string
    enemy_contact_star_id?: string
    enemy_contact_expected_at?: number
    enemy_contact_progress_starts_at?: number
    combat_tutorial_step?: number
    level_completed?: boolean
    completed_at?: number
    opening_briefing?: {
      step?: number
      completed?: boolean
      completed_at?: number
      messages?: string[]
    }
    level_two_enemy_home_star_id?: string
    level_two_cluster_target_id?: string
  }
  participants?: Record<string, { type?: 'HUMAN' | 'AGENT' | string }>
  objects?: Record<string, UniverseObject>
  time?: number
  time_updated_at_ms?: number
  events?: Record<string, UniverseEvent>
}

export interface UniverseEvent {
  type?: string
  projectile_id?: string
  target_id?: string
  hit_time?: number
  location?: { x?: number; y?: number }
  source_objectid?: string
  source_id?: string
  star_id?: string
  occurred_at?: number
  blast_at?: number
  resolved?: boolean
  resolved_at?: number
  affected?: string[]
  triggered_star_ids?: string[]
}
