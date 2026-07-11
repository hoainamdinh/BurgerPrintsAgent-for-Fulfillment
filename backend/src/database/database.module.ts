import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { OnApplicationShutdown } from '@nestjs/common';
import { MongoMemoryServer } from 'mongodb-memory-server';

let memoryServer: MongoMemoryServer | null = null;

@Module({
  imports: [
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => {
        const uri = configService.get<string>('mongo.uri');
        const isRemote = uri && (uri.startsWith('mongodb+srv://') || (!uri.includes('localhost') && !uri.includes('127.0.0.1')));
        if (process.env.USE_IN_MEMORY_SERVICES === 'true' && !isRemote) {
          memoryServer ??= await MongoMemoryServer.create();
          return { uri: memoryServer.getUri('burgerprints') };
        }
        return { uri };
      },
      inject: [ConfigService],
    }),
  ],
})
export class DatabaseModule implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await memoryServer?.stop();
    memoryServer = null;
  }
}
