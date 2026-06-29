import { Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

async function runMigrations(logger: Logger) {
  // Run pending migrations before the app accepts traffic. Using a standalone
  // DataSource (not the NestJS-managed one) so migrations complete before any
  // module initialises and tries to use tables that don't exist yet.
  const useSsl = process.env.NODE_ENV === 'production';
  const ds = new DataSource({
    type: 'postgres',
    url: process.env.DATABASE_URL,
    entities: [],
    migrations: [__dirname + '/database/migrations/*.js'],
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });
  await ds.initialize();
  const pending = await ds.runMigrations();
  logger.log(`Migrations: ${pending.length} applied`);
  await ds.destroy();
}

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  try {
    await runMigrations(logger);
  } catch (err) {
    logger.error('Migration failed, aborting startup', err as Error);
    process.exit(1);
  }

  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const config = app.get(ConfigService);

  // Security headers.
  app.use(helmet());

  // URI versioning: routes live under /v1/...
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.setGlobalPrefix('api', { exclude: [] });

  // Strict input validation: strip unknown props, reject extras, transform.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());

  const corsOrigins = config.get<string[]>('app.corsOrigins') ?? ['*'];
  app.enableCors({
    origin: corsOrigins.includes('*') ? true : corsOrigins,
    credentials: true,
  });

  app.enableShutdownHooks();

  // OpenAPI docs at /api/docs.
  const swaggerConfig = new DocumentBuilder()
    .setTitle('ECHO API')
    .setDescription('ECHO messaging platform backend API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = config.get<number>('app.port') ?? 3000;
  await app.listen(port, '0.0.0.0');
  logger.log(`ECHO API listening on port ${port}`);
  logger.log(`Swagger docs at /api/docs`);
}

void bootstrap();
