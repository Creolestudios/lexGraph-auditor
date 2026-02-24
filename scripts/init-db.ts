import neo4j, { Driver, Session } from 'neo4j-driver';
import { config } from 'dotenv';
import { join } from 'path';

// Load environment variables
config({ path: join(__dirname, '../.env') });

async function initializeDatabase() {
  const driver: Driver = neo4j.driver(
    process.env.NEO4J_URI || 'bolt://localhost:7687',
    neo4j.auth.basic(
      process.env.NEO4J_USER || 'neo4j',
      process.env.NEO4J_PASSWORD || 'password',
    ),
  );

  const session: Session = driver.session();

  try {
    console.log('Initializing LexGraph Auditor database...');

    // Create constraints
    await session.run(`
      CREATE CONSTRAINT document_id IF NOT EXISTS
      FOR (d:Document) REQUIRE d.id IS UNIQUE
    `);

    await session.run(`
      CREATE CONSTRAINT party_id IF NOT EXISTS
      FOR (p:Party) REQUIRE p.id IS UNIQUE
    `);

    await session.run(`
      CREATE CONSTRAINT clause_id IF NOT EXISTS
      FOR (c:Clause) REQUIRE c.id IS UNIQUE
    `);

    await session.run(`
      CREATE CONSTRAINT obligation_id IF NOT EXISTS
      FOR (o:Obligation) REQUIRE o.id IS UNIQUE
    `);

    // Create indexes for better query performance
    await session.run(`
      CREATE INDEX document_status IF NOT EXISTS
      FOR (d:Document) ON (d.status)
    `).catch(() => {}); // Ignore if index already exists

    await session.run(`
      CREATE INDEX document_type IF NOT EXISTS
      FOR (d:Document) ON (d.type)
    `).catch(() => {});

    await session.run(`
      CREATE INDEX party_name IF NOT EXISTS
      FOR (p:Party) ON (p.name)
    `).catch(() => {});

    console.log('Database initialized successfully');
  } catch (error) {
    console.error('Error initializing database:', error);
    throw error;
  } finally {
    await session.close();
    await driver.close();
  }
}

initializeDatabase().catch(error => {
  console.error('Failed to initialize database:', error);
  process.exit(1);
});
