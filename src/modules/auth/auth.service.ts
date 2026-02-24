import { Injectable, UnauthorizedException, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // Simulated Redis Token Cache for OAuth2 Tokens
  private tokenCache = new Map<string, any>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) { }

  /**
   * JD Requirement: OAuth2 client credentials with token caching
   */
  async validateClientCredentials(clientId: string, clientSecret: string): Promise<any> {
    const cacheKey = `oauth2:client:${clientId}`;

    // 1. Check Cache
    const cachedToken = this.tokenCache.get(cacheKey);
    if (cachedToken && cachedToken.expiresAt > Date.now()) {
      this.logger.debug(`OAuth2 Cache hit for client ${clientId}`);
      return { access_token: cachedToken.token };
    }

    // 2. Validate (Mocked for demonstration)
    if (clientId !== 'mcp-client' || clientSecret !== 'secret123') {
      throw new UnauthorizedException('Invalid client credentials');
    }

    // 3. Generate & Cache
    const payload = { sub: clientId, scopes: ['auditor:read', 'finance:write'] };
    const token = this.jwtService.sign(payload, { expiresIn: '1h' });

    this.tokenCache.set(cacheKey, {
      token,
      expiresAt: Date.now() + 3600 * 1000 // 1 hour TTl
    });

    this.logger.log(`Generated and cached new OAuth2 token for client ${clientId}`);
    return { access_token: token };
  }

  async validateUser(username: string, password: string): Promise<any> {
    const user = await this.findUserByUsername(username);

    if (user && (await bcrypt.compare(password, user.password))) {
      const { password: _, ...result } = user;
      return result;
    }
    return null;
  }

  async login(user: any) {
    const payload = {
      username: user.username,
      sub: user.userId,
      roles: user.roles || ['user'],
    };

    return {
      access_token: this.jwtService.sign(payload),
      user: {
        id: user.userId,
        username: user.username,
        roles: user.roles,
      },
    };
  }

  private async findUserByUsername(username: string): Promise<any> {
    if (username === 'admin') {
      return {
        userId: '1',
        username: 'admin',
        password: await bcrypt.hash('admin123', 10),
        roles: ['admin'],
      };
    }
    return null;
  }
}
