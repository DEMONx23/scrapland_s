import { MapSchema, Schema, type } from '@colyseus/schema';

export class PlayerSchema extends Schema {
  @type('string') sessionId: string = '';
  @type('string') playerId: string = '';
  @type('string') name: string = 'Ranger';
  @type('number') x: number = 960;
  @type('number') y: number = 700;
  @type('number') vx: number = 0;
  @type('number') vy: number = 0;
  @type('int8') facing: number = 1;
  @type('string') animState: string = 'idle';
  @type('number') animTime: number = 0;
  @type('number') aimAngle: number = 0;
  @type('string') actionType: string = '';
  @type('number') actionProgress: number = 0;
  @type('number') bowCharge: number = 0;
  @type('number') hurtTimer: number = 0;
  @type('number') hp: number = 100;
  @type('number') maxHp: number = 100;
  @type('int16') hotbarIndex: number = 0;
  @type('string') heldItemId: string = '';
  @type('string') heldSpriteKey: string = '';
  @type('string') equippedKind: string = '';
  @type('string') headArmor: string = 'none';
  @type('string') chestArmor: string = 'none';
  @type('string') legsArmor: string = 'none';
  @type('boolean') inBush: boolean = false;
}

export class EnemySchema extends Schema {
  @type('int32') id: number = 0;
  @type('string') kind: string = 'moss_stalker';
  @type('string') name: string = 'Moss Stalker';
  @type('string') biome: string = 'forest';
  @type('number') x: number = 0;
  @type('number') y: number = 0;
  @type('number') vx: number = 0;
  @type('number') vy: number = 0;
  @type('number') width: number = 28;
  @type('number') height: number = 34;
  @type('int8') facing: number = 1;
  @type('number') hp: number = 60;
  @type('number') maxHp: number = 60;
  @type('number') damage: number = 12;
  @type('number') speed: number = 95;
  @type('string') animState: string = 'idle';
  @type('number') animTime: number = 0;
  @type('number') hitFlash: number = 0;
  @type('number') hurtTimer: number = 0;
  @type('number') deadTimer: number = 0;
  @type('boolean') alerted: boolean = false;
}

export class ChestSchema extends Schema {
  @type('string') key: string = '';
  @type('string') label: string = '';
  @type('string') slotsJson: string = '[]';
}

export class WorldRoomState extends Schema {
  @type('int32') seed: number = 42071;
  @type('int16') worldGenVersion: number = 2;
  @type('int32') day: number = 1;
  @type('number') timeOfDay: number = 0.36;
  @type('string') weather: string = 'clear';
  @type({ map: PlayerSchema }) players = new MapSchema<PlayerSchema>();
  @type({ map: EnemySchema }) enemies = new MapSchema<EnemySchema>();
  @type({ map: ChestSchema }) chests = new MapSchema<ChestSchema>();
}
